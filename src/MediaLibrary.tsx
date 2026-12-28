import {useEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react';
import {FileText,Play,Pause,RefreshCw} from 'lucide-react';
import type {SupabaseClient} from '@supabase/supabase-js';

type ChatReference={id:string;title:string};
type Attachment={id:string;message_id:string;conversation_id:string;uploaded_by:string;bucket_id:string;object_path:string;file_name:string;mime_type:string;file_size:number;created_at:string;view_once:boolean;signedUrl:string|null;playbackError?:string|null;messages?:{expires_at:string|null}};
type MediaKind='audio'|'video'|'image'|'document';
type MediaItem=Attachment & {kind:MediaKind;conversationTitle:string};
type Props={client:SupabaseClient;userId:string;chats:ChatReference[];onClose:()=>void};
const getKind=(mime:string):MediaKind=>mime.startsWith('audio/')?'audio':mime.startsWith('video/')?'video':mime.startsWith('image/')?'image':'document';
const readableSize=(bytes:number)=>bytes<1024*1024?Math.max(1,Math.round(bytes/1024))+' KB':(bytes/1024/1024).toFixed(1)+' MB';

export default function MediaLibrary({client,userId,chats,onClose}:Props){
  const [items,setItems]=useState<MediaItem[]>([]);
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [filter,setFilter]=useState<'all'|'audio'|'video'|'image'|'document'>('all');
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [isPlaying,setIsPlaying]=useState(false);
  const mediaRef=useRef<HTMLMediaElement|null>(null);
  const itemRefs=useRef<Record<string,HTMLButtonElement|null>>({});

  const conversationNames=useMemo(()=>new Map(chats.map(chat=>[chat.id,chat.title])),[chats]);
  const filteredItems=useMemo(()=>filter==='all'?items:items.filter(item=>item.kind===filter),[items,filter]);
  const selected=filteredItems.find(item=>item.id===selectedId)||null;
  const counts=useMemo(()=>({all:items.length,audio:items.filter(item=>item.kind==='audio').length,video:items.filter(item=>item.kind==='video').length,image:items.filter(item=>item.kind==='image').length,document:items.filter(item=>item.kind==='document').length}),[items]);

  useEffect(()=>{
    let active=true;
    async function load(){
      setLoading(true);setError('');setNotice('');
      try{
        const conversationIds=chats.map(chat=>chat.id);
        if(!conversationIds.length){if(active)setItems([]);return;}
        const {data,error:queryError}=await client .from('message_attachments').select('*,messages!inner(expires_at)').in('conversation_id',conversationIds).eq('view_once',false).order('created_at',{ascending:false}).limit(300);
        if(queryError)throw queryError;
        const rows=(data||[]) as Attachment[];
        const prepared=await Promise.all(rows.map(async row=>{
          const expiresAt=row.messages?.expires_at||null;
          const remaining=expiresAt?Math.floor((new Date(expiresAt).getTime()-Date.now())/1000):3600;
          if(expiresAt&&remaining<=0)return {...row,signedUrl:null,playbackError:'This media has expired.',kind:getKind(row.mime_type),conversationTitle:conversationNames.get(row.conversation_id)||'Conversation'};
          const {data:signed,error:signedError}=await client.storage.from(row.bucket_id).createSignedUrl(row.object_path,Math.max(1,Math.min(3600,remaining)));
          return {...row,signedUrl:signed?.signedUrl||null,playbackError:signedError?.message||(!signed?.signedUrl?'A private playback link could not be created.':null),kind:getKind(row.mime_type),conversationTitle:conversationNames.get(row.conversation_id)||'Conversation'};
        }));
        if(active){
          setItems(prepared);
          setSelectedId(prepared[0]?.id||null);
          if(prepared.length)setNotice(prepared.length+' shared media item'+(prepared.length===1?'':'s')+' loaded. Select an audio or video item, then press Enter again or use its Play control.');
        }
      }catch(e:any){if(active)setError('Media could not be loaded. '+(e?.message||'Check your connection and try again.'));}
      finally{if(active)setLoading(false);}
    }
    void load();
    return()=>{active=false;mediaRef.current?.pause();};
  },[client,userId,chats,conversationNames]);

  function choose(item:MediaItem){
    mediaRef.current?.pause();
    setIsPlaying(false);
    setSelectedId(item.id);
    if(item.kind==='audio'||item.kind==='video')setNotice('Selected '+item.file_name+'. Press Enter again on this item or use the Play control to start playback. Use the Up and Down arrows to move between media items.');
    else setNotice(item.kind==='image'?'Photo selected. The preview is shown alongside the media list.':'File selected. Use Open or Download to view it.');
  }

  function toggleSelectedPlayback(item:MediaItem){
    const player=mediaRef.current;
    if(!item.signedUrl){void retryMediaLink(item);return;}
    if(!player){setNotice('Choose this audio or video item, then use the Play button.');return;}
    if(player.paused){
      void player.play().then(()=>{setIsPlaying(true);setNotice('Playing '+item.file_name+'. Choose Pause to stop playback.');}).catch(()=>{setIsPlaying(false);setNotice('Playback could not start. Use Retry media link if the file cannot be opened. Check that your device allows sound.');setItems(old=>old.map(value=>value.id===item.id?{...value,playbackError:'The media player could not start. Refresh the playback link and try again.'}:value));});
    }else{
      player.pause();
      setIsPlaying(false);
      setNotice('Playback paused.');
    }
  }
  async function retryMediaLink(item:MediaItem){
    if(item.playbackError==='This media has expired.'){setNotice('This media has expired and cannot be played.');return;}
    const remaining=item.messages?.expires_at?Math.floor((new Date(item.messages.expires_at).getTime()-Date.now())/1000):3600;
    if(item.messages?.expires_at&&remaining<=0){setItems(old=>old.map(value=>value.id===item.id?{...value,signedUrl:null,playbackError:'This media has expired.'}:value));setNotice('This media has expired and cannot be played.');return;}
    const {data,error}=await client.storage.from(item.bucket_id).createSignedUrl(item.object_path,Math.max(1,Math.min(3600,remaining)));
    if(error||!data?.signedUrl){const reason=error?.message||'Storage did not return a playback link.';setItems(old=>old.map(value=>value.id===item.id?{...value,playbackError:reason}:value));setNotice('VicPro could not reopen this file. '+reason);return;}
    setItems(old=>old.map(value=>value.id===item.id?{...value,signedUrl:data.signedUrl,playbackError:null}:value));
    setNotice('Media link refreshed. Press Play again to start playback.');
  }

  function onItemKeyDown(event:KeyboardEvent<HTMLButtonElement>,index:number,item:MediaItem){
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      event.preventDefault();
      const next=Math.max(0,Math.min(filteredItems.length-1,index+(event.key==='ArrowDown'?1:-1)));
      if(next===index)return;
      const target=filteredItems[next];
      choose(target);
      window.setTimeout(()=>itemRefs.current[target.id]?.focus(),0);
      return;
    }
    if(event.key==='Enter'||event.key===' '){
      event.preventDefault();
      if(selectedId===item.id&&(item.kind==='audio'||item.kind==='video'))toggleSelectedPlayback(item);
       else choose(item);
    }
  }

  return <section className="settings-panel media-library-panel" aria-labelledby="media-library-title">
    <div className="settings-heading"><div><h3 id="media-library-title">Media</h3><p className="muted">Browse photos, videos, voice notes, audio messages and files shared in your conversations.</p></div><button type="button" className="secondary-action" onClick={()=>{mediaRef.current?.pause();onClose();}}>Close media</button></div>
    {error&&<p className="profile-message error" role="alert">{error}</p>}
    {notice&&<p className="profile-message" role="status" aria-live="polite">{notice}</p>}
    <div className="media-filter-row" role="group" aria-label="Filter media by type">
      {(['all','audio','video','image','document'] as const).map(kind=><button key={kind} type="button" className={filter===kind?'media-filter selected':'media-filter'} aria-pressed={filter===kind} onClick={()=>{setFilter(kind);setSelectedId(null);mediaRef.current?.pause();}}>{kind==='all'?'All':kind==='audio'?'Voice and audio':kind==='image'?'Photos':kind==='document'?'Files':'Videos'} ({counts[kind]})</button>)}
    </div>
    {loading&&<p role="status">Loading conversation media…</p>}
    {!loading&&!filteredItems.length&&<div className="media-empty"><FileText aria-hidden="true"/><h4>No media in this category</h4><p>Files and media shared in your conversations will appear here.</p></div>}
    <div className="media-library-grid">
      <div className="media-items" role="listbox" aria-label="Shared media items">
        {filteredItems.map((item,index)=><button ref={element=>{itemRefs.current[item.id]=element;}} id={'media-item-'+index} key={item.id} type="button" role="option" aria-selected={selectedId===item.id} className={selectedId===item.id?'media-item selected':'media-item'} onClick={()=>{if(selectedId===item.id&&(item.kind==='audio'||item.kind==='video'))toggleSelectedPlayback(item);else choose(item);}} onKeyDown={event=>onItemKeyDown(event,index,item)}>
          <span className="media-kind-icon" aria-hidden="true">{item.kind==='audio'?'♫':item.kind==='video'?'▣':item.kind==='image'?'▧':'▤'}</span>
          <span className="media-item-copy"><b>{item.file_name}</b><small>{item.conversationTitle} · {new Date(item.created_at).toLocaleString()}</small><small>{item.kind.toUpperCase()} · {readableSize(Number(item.file_size)||0)}</small></span>
          {selectedId===item.id&&(item.kind==='audio'||item.kind==='video')&&<span className="media-playing" aria-label="Selected media item">Selected</span>}
        </button>)}
      </div>
      <section className="media-preview" aria-label="Selected media preview">
        {!selected?<p className="muted">Choose a media item from the list.</p>:!selected.signedUrl?<div className="media-player media-retry-panel"><p className="muted">{selected.playbackError==='This media has expired.'?'This media has expired.':selected.playbackError?'The private media link could not be opened. You can try again.':'Preparing the private media link.'}</p>{selected.playbackError!=='This media has expired.'&&<button type="button" className="primary" onClick={()=>void retryMediaLink(selected)}><RefreshCw aria-hidden="true"/> Retry media link</button>}</div>:selected.kind==='audio'?<div className="media-player"><h4>{selected.file_name}</h4><p>{selected.conversationTitle}</p><audio ref={element=>{mediaRef.current=element;}} controls preload="none" src={selected.signedUrl} aria-label={'Play '+selected.file_name} onPlay={()=>{setIsPlaying(true);setNotice('Playing '+selected.file_name+'. Choose Pause to stop playback.');}} onPause={()=>{setIsPlaying(false);setNotice('Playback paused.');}} onError={()=>{setIsPlaying(false);setItems(old=>old.map(value=>value.id===selected.id?{...value,playbackError:'The audio player could not start. Refresh the playback link and try again.'}:value));setNotice('The audio player could not start. Choose Retry media link.');}} /></div>:selected.kind==='video'?<div className="media-player"><h4>{selected.file_name}</h4><p>{selected.conversationTitle}</p><video ref={element=>{mediaRef.current=element;}} controls preload="metadata" src={selected.signedUrl} aria-label={'Play '+selected.file_name} onPlay={()=>setIsPlaying(true)} onPause={()=>setIsPlaying(false)} onError={()=>{setIsPlaying(false);setItems(old=>old.map(value=>value.id===selected.id?{...value,playbackError:'The video player could not start. Refresh the playback link and try again.'}:value));setNotice('The video player could not start. Choose Retry media link.');}} /></div>:selected.kind==='image'?<div className="media-player"><h4>{selected.file_name}</h4><img src={selected.signedUrl} alt={'Photo shared in '+selected.conversationTitle}/><a className="secondary-action" href={selected.signedUrl} target="_blank" rel="noreferrer">Open photo</a></div>:<div className="media-player"><h4>{selected.file_name}</h4><p>{selected.conversationTitle} · {readableSize(Number(selected.file_size)||0)}</p><a className="primary" href={selected.signedUrl} target="_blank" rel="noreferrer">Open file</a><a className="secondary-action" href={selected.signedUrl} download={selected.file_name}>Download file</a></div>}{selected&&(selected.kind==='audio'||selected.kind==='video')&&<button type="button" className="primary media-play-button" aria-label={(isPlaying?'Pause ':'Play ')+selected.file_name} onClick={()=>toggleSelectedPlayback(selected)}>{isPlaying?<Pause aria-hidden="true"/>:<Play aria-hidden="true"/>}{isPlaying?'Pause':'Play'}</button>}{selected?.signedUrl&&selected?.playbackError&&selected.playbackError!=='This media has expired.'&&<button type="button" className="secondary-action media-retry-button" onClick={()=>void retryMediaLink(selected)}><RefreshCw aria-hidden="true"/> Retry media link</button>}
      </section>
    </div>
    <div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={()=>{mediaRef.current?.pause();onClose();}}>Close media</button></div>
  </section>;
}