import {useEffect,useMemo,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';

type Contact={id:string;display_name:string;email?:string|null;phone?:string|null};
type ProfileData={display_name?:string|null;about?:string|null;phone?:string|null;profile_visibility?:'public'|'contacts'|'private';avatar_url?:string|null};
type StatusRow={id:string;owner_id:string;status_type:'text'|'image'|'video';text_content:string|null;media_path:string|null;media_mime_type:string|null;created_at:string;expires_at:string;audience_mode:'all'|'selected';signedUrl?:string|null};
type ContactStatusRow=StatusRow & {ownerName:string};
type Props={
  client:SupabaseClient;
  userId:string;
  email:string;
  profile:ProfileData|null;
  contacts:Contact[];
  onProfileUpdated:(patch:Partial<ProfileData>)=>void;
  onClose:()=>void;
};
const errorMessage=(error:unknown)=>error instanceof Error?error.message:(error as any)?.message||'Please try again.';
const safeName=(name:string)=>name.replace(/[^a-zA-Z0-9._-]+/g,'-').slice(0,80)||'upload';

export default function ProfileSettings({client,userId,email,profile,contacts,onProfileUpdated,onClose}:Props){
  const [displayName,setDisplayName]=useState(profile?.display_name||'');
  const [about,setAbout]=useState(profile?.about||'');
  const [visibility,setVisibility]=useState<'public'|'contacts'|'private'>(profile?.profile_visibility||'contacts');
  const [avatarUrl,setAvatarUrl]=useState<string|null>(null);
  const [avatarBusy,setAvatarBusy]=useState(false);
  const [saving,setSaving]=useState(false);
  const [phoneDraft,setPhoneDraft]=useState(profile?.phone||'');
  const [phoneAttemptId,setPhoneAttemptId]=useState('');
  const [phoneCode,setPhoneCode]=useState('');
  const [verifiedPhone,setVerifiedPhone]=useState<string|null>(null);
  const [phoneStatusLoading,setPhoneStatusLoading]=useState(false);
  const [phoneBusy,setPhoneBusy]=useState(false);
  const [phoneNotice,setPhoneNotice]=useState('');
  const [phoneError,setPhoneError]=useState('');
  const [statusText,setStatusText]=useState('');
  const [statusFile,setStatusFile]=useState<File|null>(null);
  const [expiryHours,setExpiryHours]=useState('24');
  const [audienceMode,setAudienceMode]=useState<'all'|'selected'>('all');
  const [selectedContacts,setSelectedContacts]=useState<string[]>([]);
  const [statuses,setStatuses]=useState<StatusRow[]>([]);
  const [contactStatuses,setContactStatuses]=useState<ContactStatusRow[]>([]);
  const [statusBusy,setStatusBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');

  useEffect(()=>{setDisplayName(profile?.display_name||'');setAbout(profile?.about||'');setVisibility(profile?.profile_visibility||'contacts');setPhoneDraft(profile?.phone||'');},[profile?.display_name,profile?.about,profile?.profile_visibility,profile?.phone]);

  useEffect(()=>{
    let active=true;
    setPhoneStatusLoading(true);
    void client.functions.invoke('vicpro-phone-verification',{body:{action:'status'}}).then(({data,error:statusError})=>{
      if(!active)return;
      setVerifiedPhone(!statusError&&data?.verified===true?data.phone_number:null);
      setPhoneStatusLoading(false);
    }).catch(()=>{if(active)setPhoneStatusLoading(false);});
    return()=>{active=false;};
  },[client,userId]);

  useEffect(()=>{
    let active=true;
    const loadAvatar=async()=>{
      const path=profile?.avatar_url;
      if(!path){if(active)setAvatarUrl(null);return;}
      if(/^https?:\/\//i.test(path)){if(active)setAvatarUrl(path);return;}
      const {data,error:signError}=await client.storage.from('profile-avatars').createSignedUrl(path,3600);
      if(active)setAvatarUrl(!signError?data?.signedUrl||null:null);
    };
    void loadAvatar();
    return()=>{active=false;};
  },[client,profile?.avatar_url]);

  useEffect(()=>{
    let active=true;
    const loadStatuses=async()=>{
      setStatusBusy(true);
      try{
        const now=new Date().toISOString();
        const {data:expired,error:expiredError}=await client.from('user_statuses').select('id,media_path').eq('owner_id',userId).lte('expires_at',now);
        if(!expiredError&&expired?.length){
          const oldPaths=expired.map((item:any)=>item.media_path).filter((path:string|null):path is string=>!!path);
          if(oldPaths.length)await client.storage.from('status-media').remove(oldPaths);
          await client.from('user_statuses').delete().eq('owner_id',userId).lte('expires_at',now);
        }
        const {data,error:loadError}=await client.from('user_statuses').select('*').eq('owner_id',userId).gt('expires_at',now).order('created_at',{ascending:false});
        if(loadError)throw loadError;
        const rows=(data||[]) as StatusRow[];
        const prepared=await Promise.all(rows.map(async row=>{
          if(!row.media_path)return {...row,signedUrl:null};
          const {data:signed,error:signedError}=await client.storage.from('status-media').createSignedUrl(row.media_path,3600);
          return {...row,signedUrl:signedError?null:signed?.signedUrl||null};
        }));
        if(active)setStatuses(prepared);
        const contactIds=contacts.map(person=>person.id).filter(id=>id!==userId);
        if(contactIds.length){
          const {data:sharedRows,error:sharedError}=await client.from('user_statuses').select('*').in('owner_id',contactIds).gt('expires_at',now).order('created_at',{ascending:false});
          if(sharedError)throw sharedError;
          const ownerNames=new Map(contacts.map(person=>[person.id,person.display_name]));
          const preparedShared=await Promise.all(((sharedRows||[]) as StatusRow[]).map(async row=>{
            if(!row.media_path)return {...row,signedUrl:null,ownerName:ownerNames.get(row.owner_id)||'VicPro contact'};
            const remaining=Math.max(1,Math.min(86400,Math.floor((new Date(row.expires_at).getTime()-Date.now())/1000)));
            const {data:signed,error:signedError}=await client.storage.from('status-media').createSignedUrl(row.media_path,remaining);
            return {...row,signedUrl:signedError?null:signed?.signedUrl||null,ownerName:ownerNames.get(row.owner_id)||'VicPro contact'};
          }));
          if(active)setContactStatuses(preparedShared);
        }else if(active)setContactStatuses([]);
      }catch(e){if(active)setError('Your active status updates could not be loaded. '+errorMessage(e));}
      finally{if(active)setStatusBusy(false);}
    };
    void loadStatuses();
    return()=>{active=false;};
  },[client,userId,contacts]);

  const orderedContacts=useMemo(()=>[...contacts].sort((a,b)=>a.display_name.localeCompare(b.display_name)),[contacts]);
  const toggleContact=(id:string)=>setSelectedContacts(current=>current.includes(id)?current.filter(item=>item!==id):[...current,id]);

  async function saveProfileField(field:'display_name'|'about'|'profile_visibility',value:string){
    setSaving(true);setError('');setNotice('');
    try{
      const {error:updateError}=await client.from('profiles').update({[field]:value}).eq('id',userId);
      if(updateError)throw updateError;
      onProfileUpdated({[field]:value});
      setNotice(field==='display_name'?'Your display name has been saved.':field==='about'?'Your About information has been saved.':'Your profile visibility has been updated.');
    }catch(e){setError('The profile change could not be saved. '+errorMessage(e));}
    finally{setSaving(false);}
  }

  async function startPhoneVerification(){
    setPhoneBusy(true);setPhoneError('');setPhoneNotice('');
    const {data,error:invokeError}=await client.functions.invoke('vicpro-phone-verification',{
      body:{action:'start',phone_number:phoneDraft.trim()}
    });
    setPhoneBusy(false);
    if(invokeError||data?.error){
      let detail:any=null;
      try{detail=await (invokeError as any)?.context?.json?.();}catch{}
      setPhoneError(detail?.error||data?.error||invokeError?.message||'Phone verification could not start. No SMS was sent.');
      return;
    }
    if(data?.already_verified){setVerifiedPhone(data.phone_number);setPhoneNotice('This phone number is already verified.');return;}
    setPhoneAttemptId(data.attempt_id||'');
    setPhoneCode('');
    setPhoneNotice(data.message||'A six-digit code has been sent. Enter it here to verify your number.');
  }

  async function completePhoneVerification(){
    if(!phoneAttemptId||!/^\d{6}$/.test(phoneCode.trim())){setPhoneError('Enter the six-digit code sent to your phone.');return;}
    setPhoneBusy(true);setPhoneError('');setPhoneNotice('');
    const {data,error:invokeError}=await client.functions.invoke('vicpro-phone-verification',{
      body:{action:'verify',attempt_id:phoneAttemptId,code:phoneCode.trim()}
    });
    setPhoneBusy(false);
    if(invokeError||data?.error){
      let detail:any=null;
      try{detail=await (invokeError as any)?.context?.json?.();}catch{}
      setPhoneError(detail?.error||data?.error||invokeError?.message||'Phone verification could not be completed.');
      return;
    }
    setVerifiedPhone(data.phone_number);
    setPhoneDraft(data.phone_number);
    setPhoneAttemptId('');
    setPhoneCode('');
    onProfileUpdated({phone:data.phone_number});
    setPhoneNotice('Your phone number has been verified. Contacts can now find your VicPro account using this number.');
  }

  async function uploadAvatar(file?:File){
    if(!file)return;
    if(!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type)){setError('Choose a JPG, PNG, WEBP or GIF image.');return;}
    if(file.size>5*1024*1024){setError('Choose a profile photo smaller than 5 MB.');return;}
    setAvatarBusy(true);setError('');setNotice('');
    const oldPath=profile?.avatar_url||null;
    const path=userId+'/'+Date.now()+'-'+safeName(file.name);
    try{
      const {error:uploadError}=await client.storage.from('profile-avatars').upload(path,file,{upsert:false,contentType:file.type});
      if(uploadError)throw uploadError;
      const {error:updateError}=await client.from('profiles').update({avatar_url:path}).eq('id',userId);
      if(updateError){await client.storage.from('profile-avatars').remove([path]);throw updateError;}
      if(oldPath&&!/^https?:\/\//i.test(oldPath))await client.storage.from('profile-avatars').remove([oldPath]);
      onProfileUpdated({avatar_url:path});
      const {data:signed}=await client.storage.from('profile-avatars').createSignedUrl(path,3600);
      setAvatarUrl(signed?.signedUrl||null);
      setNotice('Your profile picture has been uploaded and saved privately.');
    }catch(e){setError('The profile picture could not be saved. '+errorMessage(e));}
    finally{setAvatarBusy(false);}
  }

  async function createStatus(){
    const text=statusText.trim();
    if(!statusFile&&!text){setError('Enter text or choose a photo or video for your status.');return;}
    if(audienceMode==='selected'&&!selectedContacts.length){setError('Select at least one saved contact for this status.');return;}
    if(statusFile){
      const isImage=statusFile.type.startsWith('image/');
      const isVideo=['video/mp4','video/webm','video/quicktime'].includes(statusFile.type);
      if(!isImage&&!isVideo){setError('Choose a supported photo or video file.');return;}
      if(statusFile.size>50*1024*1024){setError('Choose a photo or video smaller than 50 MB.');return;}
    }
    setStatusBusy(true);setError('');setNotice('');
    let uploadedPath:string|null=null;
    let insertedId:string|null=null;
    try{
      let statusType:'text'|'image'|'video'='text';
      if(statusFile){
        statusType=statusFile.type.startsWith('video/')?'video':'image';
        uploadedPath=userId+'/'+Date.now()+'-'+safeName(statusFile.name);
        const {error:uploadError}=await client.storage.from('status-media').upload(uploadedPath,statusFile,{upsert:false,contentType:statusFile.type});
        if(uploadError)throw uploadError;
      }
      const createdAt=new Date();
      const expiresAt=new Date(createdAt.getTime()+Number(expiryHours)*60*60*1000);
      const {data:inserted,error:insertError}=await client.from('user_statuses').insert({
        owner_id:userId,status_type:statusType,text_content:text||null,media_path:uploadedPath,
        media_mime_type:statusFile?.type||null,expires_at:expiresAt.toISOString(),audience_mode:audienceMode
      }).select('id').single();
      if(insertError)throw insertError;
      insertedId=inserted.id;
      if(audienceMode==='selected'){
        const audience=selectedContacts.map(viewer_id=>({status_id:inserted.id,owner_id:userId,viewer_id}));
        const {error:audienceError}=await client.from('user_status_audience').insert(audience);
        if(audienceError)throw audienceError;
      }
      setStatusText('');setStatusFile(null);setSelectedContacts([]);setExpiryHours('24');setAudienceMode('all');
      setNotice('Your new status is published. Existing active status updates have been kept.');
      const {data:rows,error:reloadError}=await client.from('user_statuses').select('*').eq('owner_id',userId).gt('expires_at',new Date().toISOString()).order('created_at',{ascending:false});
      if(reloadError)throw reloadError;
      const prepared=await Promise.all(((rows||[]) as StatusRow[]).map(async row=>{
        if(!row.media_path)return {...row,signedUrl:null};
        const {data:signed}=await client.storage.from('status-media').createSignedUrl(row.media_path,3600);
        return {...row,signedUrl:signed?.signedUrl||null};
      }));
      setStatuses(prepared);
    }catch(e){
      if(insertedId)await client.from('user_statuses').delete().eq('id',insertedId).eq('owner_id',userId);
      if(uploadedPath)await client.storage.from('status-media').remove([uploadedPath]);
      setError('Your status could not be published. '+errorMessage(e));
    }finally{setStatusBusy(false);}
  }

  async function deleteStatus(status:StatusRow){
    setStatusBusy(true);setError('');setNotice('');
    try{
      const {error:deleteError}=await client.from('user_statuses').delete().eq('id',status.id).eq('owner_id',userId);
      if(deleteError)throw deleteError;
      if(status.media_path){const {error:removeError}=await client.storage.from('status-media').remove([status.media_path]);if(removeError)setNotice('The status was deleted. Its private media file could not yet be removed.');}
      setStatuses(current=>current.filter(row=>row.id!==status.id));
      if(!notice)setNotice('Status update deleted.');
    }catch(e){setError('The status update could not be deleted. '+errorMessage(e));}
    finally{setStatusBusy(false);}
  }

  return <section className="settings-panel profile-panel profile-manager" aria-labelledby="profile-manager-title">
    <div className="settings-heading">
      <div><h3 id="profile-manager-title">Profile</h3><p className="muted">Update your name, photo, About information, privacy and temporary status updates.</p></div>
      <button type="button" className="secondary-action" onClick={onClose}>Close profile</button>
    </div>
    {error&&<p className="profile-message error" role="alert">{error}</p>}
    {notice&&<p className="profile-message" role="status" aria-live="polite">{notice}</p>}
    <section className="profile-card" aria-labelledby="profile-picture-title">
      <h4 id="profile-picture-title">Profile picture</h4>
      <div className="profile-picture-row">
        {avatarUrl?<img className="profile-picture-preview" src={avatarUrl} alt="Your current profile picture"/>:<div className="profile-picture-placeholder" aria-hidden="true">{(displayName||'VP').split(' ').map(part=>part[0]).slice(0,2).join('').toUpperCase()}</div>}
        <div><p className="muted">This picture is stored in your private VicPro profile storage.</p><label className="file-button" htmlFor="profile-picture-upload">Choose profile picture</label><input id="profile-picture-upload" className="visually-hidden-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" disabled={avatarBusy} onChange={event=>{void uploadAvatar(event.currentTarget.files?.[0]);event.currentTarget.value='';}}/>{avatarBusy&&<span role="status">Uploading profile picture…</span>}</div>
      </div>
    </section>
    <section className="profile-card" aria-labelledby="profile-details-title">
      <h4 id="profile-details-title">Profile details</h4>
      <div className="settings-row"><div><label htmlFor="profile-display-name">Display name</label><p className="muted">This is the name other VicPro users see.</p></div><input id="profile-display-name" autoComplete="name" maxLength={60} value={displayName} onChange={event=>setDisplayName(event.target.value)}/><button type="button" className="primary" disabled={saving||displayName.trim().length<2||displayName.trim()===(profile?.display_name||'')} onClick={()=>void saveProfileField('display_name',displayName.trim())}>Save name</button></div>
      <div className="settings-row"><div><label htmlFor="profile-about">About</label><p className="muted">A short introduction people can read on your profile.</p></div><textarea id="profile-about" rows={3} maxLength={320} value={about} onChange={event=>setAbout(event.target.value)} placeholder="Write a little about yourself"/><button type="button" className="primary" disabled={saving||about.trim()===(profile?.about||'')} onClick={()=>void saveProfileField('about',about.trim())}>Save About</button></div>
      <div className="settings-row"><div><b>Email address</b><p className="muted">Your VicPro sign-in email.</p></div><span>{email||'Not available'}</span></div>
      <div className="settings-row"><div><b>VicPro ID</b><p className="muted">People can use this ID to find your account.</p></div><strong>{(profile as any)?.vicpro_id||'Available in your account'}</strong></div>
      <div className="settings-row"><div><label htmlFor="profile-phone-number">Phone number (optional)</label><p className="muted">This is never required to create or use your VicPro account. A phone number is used for account discovery only after ownership is verified.</p></div><input id="profile-phone-number" type="tel" inputMode="tel" autoComplete="tel" placeholder="+254 7XX XXX XXX or international number" maxLength={20} value={phoneDraft} onChange={event=>{setPhoneDraft(event.target.value);setPhoneAttemptId('');setPhoneCode('');setPhoneError('');setPhoneNotice('');}}/><button type="button" className="primary" disabled={phoneBusy||phoneStatusLoading||phoneDraft.trim().length<9||verifiedPhone===phoneDraft.trim()} onClick={()=>void startPhoneVerification()}>{phoneBusy?'Please wait…':verifiedPhone===phoneDraft.trim()?'Verified':'Send verification code'}</button></div>
      {verifiedPhone&&<p className="profile-message" role="status">Verified phone number: {verifiedPhone}</p>}
      {phoneStatusLoading&&<p className="muted" role="status">Checking phone verification status…</p>}
      {phoneError&&<p className="profile-message error" role="alert">{phoneError}</p>}
      {phoneNotice&&<p className="profile-message" role="status" aria-live="polite">{phoneNotice}</p>}
      {phoneAttemptId&&<div className="settings-row"><div><label htmlFor="profile-phone-code">Six-digit verification code</label><p className="muted">The code expires after 5 minutes. Do not share it with anyone.</p></div><input id="profile-phone-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={phoneCode} onChange={event=>setPhoneCode(event.target.value.replace(/\D/g,'').slice(0,6))}/><button type="button" className="primary" disabled={phoneBusy||phoneCode.trim().length!==6} onClick={()=>void completePhoneVerification()}>{phoneBusy?'Verifying…':'Verify phone number'}</button></div>}
      <div className="settings-row"><div><label htmlFor="profile-visibility">Profile visibility</label><p className="muted">Choose who can view your profile picture and profile information.</p></div><select id="profile-visibility" value={visibility} onChange={event=>{const value=event.target.value as 'public'|'contacts'|'private';setVisibility(value);void saveProfileField('profile_visibility',value);}}><option value="public">Public</option><option value="contacts">Saved contacts</option><option value="private">Private</option></select></div>
    </section>
    <section className="profile-card" aria-labelledby="status-compose-title">
      <h4 id="status-compose-title">Create a status update</h4>
      <p className="muted">Text, photo and video updates are separate posts. Publishing a new update does not remove your earlier active updates.</p>
      <label htmlFor="status-text">Status text</label>
      <textarea id="status-text" rows={3} maxLength={700} value={statusText} onChange={event=>setStatusText(event.target.value)} placeholder="What would you like to share?"/>
      <div className="settings-row"><label htmlFor="status-media">Add a photo or video (optional)</label><input id="status-media" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" onChange={event=>{setStatusFile(event.currentTarget.files?.[0]||null);event.currentTarget.value='';}}/><span>{statusFile?.name||'No media selected'}</span>{statusFile&&<button type="button" className="secondary-action" onClick={()=>setStatusFile(null)}>Remove selected media</button>}</div>
      <div className="settings-row"><label htmlFor="status-expiry">Status expiry</label><select id="status-expiry" value={expiryHours} onChange={event=>setExpiryHours(event.target.value)}><option value="1">1 hour</option><option value="6">6 hours</option><option value="12">12 hours</option><option value="24">24 hours (default)</option></select></div>
      <fieldset className="status-audience"><legend>Who can view this status?</legend><label><input type="radio" name="status-audience" checked={audienceMode==='all'} onChange={()=>setAudienceMode('all')}/> All saved contacts</label><label><input type="radio" name="status-audience" checked={audienceMode==='selected'} onChange={()=>setAudienceMode('selected')}/> Only selected saved contacts</label></fieldset>
      {audienceMode==='selected'&&<fieldset className="status-contact-picker"><legend>Select contacts for this status</legend>{orderedContacts.length?orderedContacts.map(person=><label key={person.id}><input type="checkbox" checked={selectedContacts.includes(person.id)} onChange={()=>toggleContact(person.id)}/>{person.display_name}</label>):<p className="muted">You have no saved contacts yet. Save a contact before using a selected audience.</p>}</fieldset>}
      <button type="button" className="primary" disabled={statusBusy||(!statusText.trim()&&!statusFile)} onClick={()=>void createStatus()}>Publish status</button>
    </section>
    <section className="profile-card" aria-labelledby="active-status-title">
      <h4 id="active-status-title">Your active status updates</h4>
      {statusBusy&&<p role="status">Loading or saving status updates…</p>}
      {!statusBusy&&!statuses.length&&<p className="muted">You do not have any active status updates.</p>}
      <div className="status-list">{statuses.map(status=><article className="status-item" key={status.id}>
        <div className="status-item-content">{status.status_type==='image'&&status.signedUrl&&<img src={status.signedUrl} alt="Status photo"/>}{status.status_type==='video'&&status.signedUrl&&<video controls preload="metadata" aria-label="Status video"><source src={status.signedUrl} type={status.media_mime_type||undefined}/></video>}{status.text_content&&<p>{status.text_content}</p>}<small>Expires {new Date(status.expires_at).toLocaleString()} · {status.audience_mode==='all'?'All saved contacts':'Selected contacts'}</small></div>
        <button type="button" className="secondary-action danger-action" disabled={statusBusy} onClick={()=>void deleteStatus(status)}>Delete status</button>
      </article>)}</div>
    </section>
    <section className="profile-card contact-status-card" aria-labelledby="contact-status-title">
      <h4 id="contact-status-title">Updates from saved contacts</h4>
      <p className="muted">These are the active updates your saved contacts have chosen to share with you. Each update expires separately.</p>
      {!contactStatuses.length&&<p className="muted">There are no active updates shared with you right now.</p>}
      <div className="status-list">{contactStatuses.map(status=><article className="status-item" key={'contact-status-'+status.id}>
        <div className="status-item-content"><b>{status.ownerName}</b>{status.status_type==='image'&&status.signedUrl&&<img src={status.signedUrl} alt={'Photo status shared by '+status.ownerName}/>}{status.status_type==='video'&&status.signedUrl&&<video controls preload="metadata" aria-label={'Video status shared by '+status.ownerName}><source src={status.signedUrl} type={status.media_mime_type||undefined}/></video>}{status.text_content&&<p>{status.text_content}</p>}<small>Expires {new Date(status.expires_at).toLocaleString()}</small></div>
      </article>)}</div>
    </section>
    <div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={onClose}>Close profile</button></div>
  </section>;
}