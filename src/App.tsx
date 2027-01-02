import {useEffect,useMemo,useRef,useState,type KeyboardEvent as ReactKeyboardEvent} from 'react';
import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import ProfileSettings from './ProfileSettings';
import MediaLibrary from './MediaLibrary';
import VicProAdmin from './VicProAdmin';
import VicProUpgrade from './VicProUpgrade';
import * as tus from 'tus-js-client';
import {jsPDF} from 'jspdf';
import {Phone,Video,MessageCircle,Users,Search,Plus,Send,Paperclip,MoreHorizontal,LogOut,ShieldCheck,PhoneOff,Camera,Mic,Smile,FileText,Image as ImageIcon,FileVideo,X,ContactRound,Download,UserRound,MonitorUp,Eye,Settings,Trash2,Volume2,VolumeX,Pause,Play,Home,Bot,Languages,CreditCard,RefreshCw,ThumbsUp,ThumbsDown} from 'lucide-react';
type PlatformConfig={maintenance_mode?:boolean;maintenance_message?:string;announcement_enabled?:boolean;announcement_message?:string;feature_flags?:Record<string,boolean>};
type Profile={id:string;display_name:string;email:string|null;phone:string|null;avatar_url:string|null;vicpro_id?:string;preferred_language?:string|null;status?:string;about?:string|null;profile_visibility?:'public'|'contacts'|'private'};
type Attachment={id:string;message_id:string;conversation_id:string;uploaded_by:string;bucket_id:string;object_path:string;file_name:string;mime_type:string;file_size:number;view_once?:boolean;viewed_at?:string|null;signedUrl?:string;playbackError?:string|null};
type Chat={id:string;title:string;last_message?:string;updated_at?:string;other?:Profile;unread?:number;is_group?:boolean;created_by?:string};
type MessageReceipt={message_id:string;conversation_id:string;recipient_id:string;delivered_at:string|null;read_at:string|null};
type AssistantArtifact={fileName:string;format:'txt'|'md'|'csv'|'json'|'html'|'pdf';content:string};
type AssistantOnlineAudioPlayback={context:AudioContext;buffer:AudioBuffer;source:AudioBufferSourceNode|null;startedAt:number;offset:number;paused:boolean;finished:boolean};
type AssistantMessage={role:'user'|'assistant';content:string;artifact?:AssistantArtifact;audioRequested?:boolean};
type AssistantChatSummary={id:string;title:string;updatedAt:string;messageCount:number};
type MessageReaction={id:string;message_id:string;conversation_id:string;user_id:string;emoji:string;created_at:string};
type Msg={id:string;conversation_id:string;sender_id:string;body:string;created_at:string;expires_at?:string|null;message_type?:'message'|'post'|'comment';reply_to_message_id?:string|null;forwarded_from_message_id?:string|null;attachment?:Attachment;receipt?:MessageReceipt;receipts?:MessageReceipt[]};
type AddressBookEntry={id:string;display_name:string;email:string|null;phone:string|null;source:'manual'|'google';google_resource_name?:string|null;linked_user_id?:string|null;created_at?:string};
const url=import.meta.env.VITE_SUPABASE_URL as string|undefined; const key=import.meta.env.VITE_SUPABASE_ANON_KEY as string|undefined;
const supabase:SupabaseClient|null=url&&key?createClient(url,key):null;
const ASSISTANT_VOICE_SILENCE_MS=20_000;
const ASSISTANT_VOICE_RESTART_MS=300;
const MAX_ATTACHMENT_BYTES=50*1024*1024;
const RESUMABLE_UPLOAD_THRESHOLD=6*1024*1024;

function renderLinkedMessageBody(body:string){
 const parts:any[]=[];
 const pattern=/(https?:\/\/|www\.)[^\s<>"']+/gi;
 let cursor=0,match:RegExpExecArray|null,partIndex=0;
 while((match=pattern.exec(body))){
  let visibleUrl=match[0],trailing='';
  while(/[.,!?;:]$/.test(visibleUrl)){trailing=visibleUrl.slice(-1)+trailing;visibleUrl=visibleUrl.slice(0,-1);}
  if(!visibleUrl)continue;
  parts.push(body.slice(cursor,match.index));
  const href=visibleUrl.toLowerCase().startsWith('www.')?'https://'+visibleUrl:visibleUrl;
  let safeUrl='';
  try{const parsed=new URL(href);if(parsed.protocol==='http:'||parsed.protocol==='https:')safeUrl=parsed.href;}catch{}
  if(safeUrl)parts.push(<a key={'shared-link-'+partIndex++} href={safeUrl} target="_blank" rel="noopener noreferrer" aria-label={'Open shared link in a new tab: '+visibleUrl}>{visibleUrl}</a>);
  else parts.push(visibleUrl);
  parts.push(trailing);
  cursor=match.index+match[0].length;
 }
 parts.push(body.slice(cursor));
 return <span className="message-body-text">{parts}</span>;
}
const attachmentMimeType=(file:File)=>{
 const extension=file.name.toLowerCase().split('.').pop()||'';
 const known:Record<string,string>={
  pdf:'application/pdf',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt:'application/vnd.ms-powerpoint',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt:'text/plain',csv:'text/csv',rtf:'application/rtf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',
  gif:'image/gif',webp:'image/webp',heic:'image/heic',mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',
  mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',m4a:'audio/mp4',zip:'application/zip'
 };
 return !file.type||file.type==='application/octet-stream'?(known[extension]||file.type||'application/octet-stream'):file.type;
};

type LocalSoundKind = 'call'|'outgoing'|'sent'|'received'|'group';
type LocalSoundEntry = {blob:Blob; fileName:string; mimeType:string};
function openLocalSoundDb():Promise<IDBDatabase>{
 return new Promise((resolve,reject)=>{
  if(!('indexedDB' in window)){reject(new Error('This browser does not support local sound storage.'));return;}
  const request=window.indexedDB.open('vicpro-phone-local-sounds',1);
  request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('sounds'))request.result.createObjectStore('sounds');};
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error||new Error('Could not open local sound storage.'));
 });
}
async function storeLocalSound(kind:LocalSoundKind,file:File):Promise<void>{
 const db=await openLocalSoundDb();
 await new Promise<void>((resolve,reject)=>{
  const tx=db.transaction('sounds','readwrite');
  tx.objectStore('sounds').put({blob:file,fileName:file.name,mimeType:file.type} satisfies LocalSoundEntry,kind);
  tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error||new Error('Could not save the sound.'));
 });
 db.close();
}
async function readLocalSound(kind:LocalSoundKind):Promise<LocalSoundEntry|null>{
 const db=await openLocalSoundDb();
 const entry=await new Promise<LocalSoundEntry|null>((resolve,reject)=>{
  const request=db.transaction('sounds','readonly').objectStore('sounds').get(kind);
  request.onsuccess=()=>resolve((request.result as LocalSoundEntry|undefined)||null);
  request.onerror=()=>reject(request.error||new Error('Could not read the saved sound.'));
 });
 db.close();return entry;
}
async function deleteLocalSound(kind:LocalSoundKind):Promise<void>{
 const db=await openLocalSoundDb();
 try{
  await new Promise<void>((resolve,reject)=>{
   const tx=db.transaction('sounds','readwrite');
   tx.objectStore('sounds').delete(kind);
   tx.oncomplete=()=>resolve();
   tx.onerror=()=>reject(tx.error||new Error('Could not remove the saved sound.'));
   tx.onabort=()=>reject(tx.error||new Error('Sound removal was cancelled.'));
  });
 }finally{db.close();}
}
function scheduleBuiltInSound(ctx:AudioContext,choice:string,offset=0){
 const patterns:Record<string,number[]>={
  piano:[523.25,659.25,783.99,659.25,523.25],
  soft:[392,493.88,587.33],
  bell:[880,0,659.25,0,880],
  classic:[440,0,440,0,523.25],
  sent:[659.25,880],
  received:[784,659.25,784],
  none:[]
 };
 const notes=patterns[choice]||patterns.piano;
 notes.forEach((frequency,index)=>{
  if(!frequency)return;
  const start=ctx.currentTime+offset+index*0.19;
  const oscillator=ctx.createOscillator(),gain=ctx.createGain();
  oscillator.type=choice==='bell'?'sine':'triangle';
  oscillator.frequency.setValueAtTime(frequency,start);
  gain.gain.setValueAtTime(0.0001,start);
  gain.gain.exponentialRampToValueAtTime(0.045,start+0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001,start+0.17);
  oscillator.connect(gain);gain.connect(ctx.destination);
  oscillator.start(start);oscillator.stop(start+0.18);
 });
}


type CallSongPreset={bpm:number;beats:number;melody:Array<[number,number]>;chords:number[][];lead:OscillatorType;pad:OscillatorType;filter:number};
const callSongPresets:Record<string,CallSongPreset>={
 sunrise:{bpm:108,beats:16,lead:'triangle',pad:'sine',filter:2600,chords:[[60,64,67],[57,60,64],[53,57,60],[55,59,62]],melody:[[72,1],[76,1],[79,2],[76,1],[74,1],[72,2],[67,1],[72,1],[76,2],[79,1],[81,1],[84,2]]},
 waltz:{bpm:96,beats:12,lead:'sine',pad:'triangle',filter:2200,chords:[[65,69,72],[60,64,67],[62,65,69],[58,62,65]],melody:[[77,1],[76,1],[72,1],[74,1],[72,1],[69,1],[72,1],[74,1],[77,1],[76,1],[74,1],[72,1]]},
 celebration:{bpm:132,beats:16,lead:'sawtooth',pad:'sine',filter:1900,chords:[[67,71,74],[62,66,69],[64,67,71],[60,64,67]],melody:[[79,.5],[83,.5],[86,1],[0,.5],[86,.5],[83,1],[81,1],[79,1.5],[0,.5],[81,.5],[83,.5],[86,1],[88,1],[86,1],[83,1],[79,2],[74,2]]},
 gentle:{bpm:84,beats:16,lead:'sine',pad:'triangle',filter:1700,chords:[[62,66,69],[59,62,66],[55,59,62],[57,61,64]],melody:[[74,2],[77,2],[81,2],[79,2],[77,2],[74,2],[72,2],[69,2]]},
 vicpro:{bpm:120,beats:16,lead:'triangle',pad:'sine',filter:2400,chords:[[64,67,71],[60,64,67],[67,71,74],[62,66,69]],melody:[[67,1],[71,1],[74,2],[79,1],[74,1],[71,2],[69,1],[72,1],[76,2],[74,1],[72,1],[67,2]]}
};
const outgoingRingbackPresets:Record<string,{notes:number[][];duration:number;gap:number;wave:OscillatorType;volume:number}>={
 ringback:{notes:[[440,480]],duration:1.08,gap:.12,wave:'sine',volume:.055},
 classic:{notes:[[440],[440],[523]],duration:.24,gap:.08,wave:'triangle',volume:.05},
 soft:{notes:[[392],[493.88],[587.33]],duration:.24,gap:.09,wave:'sine',volume:.042},
 digital:{notes:[[880],[659.25],[988]],duration:.2,gap:.07,wave:'square',volume:.028},
 warm:{notes:[[523.25],[440],[392]],duration:.28,gap:.08,wave:'triangle',volume:.04},
 bright:{notes:[[784],[988],[1174.66]],duration:.21,gap:.07,wave:'sine',volume:.045},
 pulse:{notes:[[554.37,659.25],[554.37,659.25]],duration:.32,gap:.12,wave:'triangle',volume:.042}
};
function scheduleOutgoingRingbackTone(ctx:AudioContext,offset=0,choice='ringback'){
 const preset=outgoingRingbackPresets[choice]||outgoingRingbackPresets.ringback;
 let cursor=0;
 preset.notes.forEach(frequencies=>{
  const start=ctx.currentTime+offset+cursor;
  frequencies.forEach(frequency=>{
   const oscillator=ctx.createOscillator(),gain=ctx.createGain();
   oscillator.type=preset.wave;oscillator.frequency.setValueAtTime(frequency,start);
   gain.gain.setValueAtTime(.0001,start);
   gain.gain.exponentialRampToValueAtTime(preset.volume,start+.025);
   gain.gain.setValueAtTime(preset.volume,start+preset.duration*.72);
   gain.gain.exponentialRampToValueAtTime(.0001,start+preset.duration);
   oscillator.connect(gain);gain.connect(ctx.destination);
   oscillator.start(start);oscillator.stop(start+preset.duration+.02);
  });
  cursor+=preset.duration+preset.gap;
 });
 return Math.ceil((cursor+.1)*1000);
}
function getInitialCallSound():string{
 const saved=localStorage.getItem('vicpro-call-sound')||'sunrise';
 const migrated:Record<string,string>={piano:'sunrise',soft:'gentle',bell:'celebration',classic:'vicpro',sent:'sunrise',received:'waltz'};
 const choice=migrated[saved]||saved;
 const allowed=['sunrise','waltz','celebration','gentle','vicpro','none','custom'];
 const result=allowed.includes(choice)?choice:'sunrise';
 if(result!==saved)localStorage.setItem('vicpro-call-sound',result);
 return result;
}
function callSongDurationMs(choice:string):number{
 const song=callSongPresets[choice];
 return song?Math.ceil(song.beats*60/song.bpm*1000)+250:0;
}
function scheduleCallSongNote(ctx:AudioContext,midi:number,start:number,duration:number,volume:number,wave:OscillatorType,filterFrequency:number){
 if(midi<=0||duration<=0)return;
 const oscillator=ctx.createOscillator(),filter=ctx.createBiquadFilter(),gain=ctx.createGain();
 oscillator.type=wave;
 oscillator.frequency.setValueAtTime(440*Math.pow(2,(midi-69)/12),start);
 filter.type='lowpass';
 filter.frequency.setValueAtTime(filterFrequency,start);
 const attack=Math.min(.045,duration*.28);
 const releaseAt=Math.max(attack+.02,duration*.72);
 gain.gain.setValueAtTime(.0001,start);
 gain.gain.exponentialRampToValueAtTime(Math.max(.0002,volume),start+attack);
 gain.gain.setValueAtTime(Math.max(.0002,volume*.68),start+releaseAt);
 gain.gain.exponentialRampToValueAtTime(.0001,start+duration);
 oscillator.connect(filter);filter.connect(gain);gain.connect(ctx.destination);
 oscillator.start(start);oscillator.stop(start+duration+.025);
}
function scheduleCallSong(ctx:AudioContext,choice:string,offset=0):number{
 const song=callSongPresets[choice];
 if(!song)return 0;
 const beat=60/song.bpm,startsAt=ctx.currentTime+offset+.06;
 const beatsPerChord=song.beats/song.chords.length;
 song.chords.forEach((chord,index)=>{
  const chordStart=startsAt+index*beatsPerChord*beat;
  const chordDuration=beatsPerChord*beat*.94;
  chord.forEach(note=>scheduleCallSongNote(ctx,note,chordStart,chordDuration,.009,song.pad,song.filter*.7));
  scheduleCallSongNote(ctx,chord[0]-24,chordStart,Math.min(chordDuration,beat*1.8),.035,'sine',260);
  const arpeggio=[chord[0]+12,chord[2]+12,chord[1]+12,chord[2]+12];
  for(let step=0;step<Math.ceil(beatsPerChord*2);step++){
   const at=chordStart+step*.5*beat;
   scheduleCallSongNote(ctx,arpeggio[step%arpeggio.length],at,beat*.34,.018,song.lead,song.filter);
  }
 });
 let cursor=0;
 song.melody.forEach(([note,beats])=>{
  if(note>0)scheduleCallSongNote(ctx,note,startsAt+cursor*beat,beats*beat*.94,.075,song.lead,song.filter);
  cursor+=beats;
 });
 return callSongDurationMs(choice);
}

const initials=(s:string)=>s.split(' ').map(x=>x[0]).slice(0,2).join('').toUpperCase();
const getAuthRedirectUrl=()=>window.vicpro?.platform?'vicpro://auth/callback':window.location.origin+window.location.pathname;
const commonEmojis=[{emoji:'😀',name:'grinning face'},{emoji:'😃',name:'smiling face'},{emoji:'😄',name:'smiling face with open mouth'},{emoji:'😁',name:'grin'},{emoji:'😆',name:'laughing face'},{emoji:'😂',name:'face with tears of joy'},{emoji:'🤣',name:'rolling on the floor laughing'},{emoji:'😊',name:'smiling face with smiling eyes'},{emoji:'😍',name:'heart eyes'},{emoji:'🥰',name:'smiling face with hearts'},{emoji:'😘',name:'kiss'},{emoji:'😎',name:'cool face'},{emoji:'🤔',name:'thinking face'},{emoji:'😭',name:'crying face'},{emoji:'😢',name:'sad face'},{emoji:'😡',name:'angry face'},{emoji:'👍',name:'thumbs up'},{emoji:'👎',name:'thumbs down'},{emoji:'👏',name:'clapping hands'},{emoji:'🙏',name:'folded hands'},{emoji:'❤️',name:'red heart'},{emoji:'💕',name:'two hearts'},{emoji:'🔥',name:'fire'},{emoji:'🎉',name:'party popper'},{emoji:'✅',name:'check mark'},{emoji:'👋',name:'waving hand'},{emoji:'💯',name:'hundred points'},{emoji:'🙌',name:'raising hands'},{emoji:'🤝',name:'handshake'},{emoji:'🌹',name:'rose'},{emoji:'☀️',name:'sun'},{emoji:'🎵',name:'music note'},{emoji:'🍀',name:'four leaf clover'},{emoji:'🐱',name:'cat'},{emoji:'🐶',name:'dog'},{emoji:'😅',name:'grinning face with sweat'},{emoji:'😇',name:'smiling face with halo'},{emoji:'😉',name:'winking face'},{emoji:'😌',name:'relieved face'},{emoji:'😋',name:'savoring food'},{emoji:'😜',name:'winking tongue'},{emoji:'🤗',name:'hugging face'},{emoji:'🤩',name:'star struck'},{emoji:'🥳',name:'partying face'},{emoji:'🤯',name:'exploding head'},{emoji:'😴',name:'sleeping face'},{emoji:'🤒',name:'face with thermometer'},{emoji:'🤕',name:'face with head bandage'},{emoji:'🤢',name:'nauseated face'},{emoji:'🤮',name:'vomiting face'},{emoji:'🥶',name:'cold face'},{emoji:'🥵',name:'hot face'},{emoji:'😱',name:'screaming face'},{emoji:'😤',name:'face with steam'},{emoji:'🤫',name:'shushing face'},{emoji:'🤭',name:'face with hand over mouth'},{emoji:'🫡',name:'saluting face'},{emoji:'🫶',name:'heart hands'},{emoji:'👀',name:'eyes'},{emoji:'💪',name:'flexed biceps'},{emoji:'🫂',name:'people hugging'},{emoji:'🤲',name:'palms up together'},{emoji:'✌️',name:'victory hand'},{emoji:'🤞',name:'crossed fingers'},{emoji:'🤟',name:'love you gesture'},{emoji:'👌',name:'OK hand'},{emoji:'☝️',name:'index finger up'},{emoji:'👇',name:'pointing down'},{emoji:'👉',name:'pointing right'},{emoji:'👈',name:'pointing left'},{emoji:'🧡',name:'orange heart'},{emoji:'💛',name:'yellow heart'},{emoji:'💚',name:'green heart'},{emoji:'💙',name:'blue heart'},{emoji:'💜',name:'purple heart'},{emoji:'🖤',name:'black heart'},{emoji:'🤍',name:'white heart'},{emoji:'💔',name:'broken heart'},{emoji:'💖',name:'sparkling heart'},{emoji:'💗',name:'growing heart'},{emoji:'💘',name:'heart with arrow'},{emoji:'💞',name:'revolving hearts'},{emoji:'💟',name:'heart decoration'},{emoji:'💋',name:'kiss mark'},{emoji:'🌹',name:'rose'},{emoji:'🌻',name:'sunflower'},{emoji:'🌷',name:'tulip'},{emoji:'🌈',name:'rainbow'},{emoji:'⭐',name:'star'},{emoji:'🌟',name:'glowing star'},{emoji:'✨',name:'sparkles'},{emoji:'⚡',name:'lightning'},{emoji:'🎊',name:'confetti ball'},{emoji:'🎂',name:'birthday cake'},{emoji:'🎁',name:'wrapped gift'},{emoji:'🏆',name:'trophy'},{emoji:'🥇',name:'first place medal'},{emoji:'⚽',name:'soccer ball'},{emoji:'🏀',name:'basketball'},{emoji:'🎶',name:'musical notes'},{emoji:'🌙',name:'crescent moon'},{emoji:'☁️',name:'cloud'},{emoji:'🌧️',name:'cloud with rain'},{emoji:'⛈️',name:'cloud with lightning and rain'},{emoji:'❄️',name:'snowflake'},{emoji:'☕',name:'hot beverage'},{emoji:'🍕',name:'pizza'},{emoji:'🍔',name:'hamburger'},{emoji:'🍟',name:'french fries'},{emoji:'🍰',name:'shortcake'},{emoji:'🍎',name:'red apple'},{emoji:'🍌',name:'banana'},{emoji:'🍉',name:'watermelon'},{emoji:'🍇',name:'grapes'},{emoji:'🍓',name:'strawberry'},{emoji:'🥑',name:'avocado'},{emoji:'🌽',name:'ear of corn'},{emoji:'🐭',name:'mouse'},{emoji:'🐰',name:'rabbit'},{emoji:'🦊',name:'fox'},{emoji:'🐻',name:'bear'},{emoji:'🐼',name:'panda'},{emoji:'🐸',name:'frog'},{emoji:'🐵',name:'monkey'},{emoji:'🦁',name:'lion'},{emoji:'🐯',name:'tiger'},{emoji:'🐮',name:'cow'},{emoji:'🐷',name:'pig'},{emoji:'🐧',name:'penguin'},{emoji:'🐦',name:'bird'},{emoji:'🦋',name:'butterfly'},{emoji:'🐝',name:'honeybee'},{emoji:'🐢',name:'turtle'},{emoji:'🐬',name:'dolphin'},{emoji:'🐳',name:'whale'},{emoji:'🌍',name:'globe Europe Africa'},{emoji:'🚗',name:'car'},{emoji:'🚕',name:'taxi'},{emoji:'🚀',name:'rocket'},{emoji:'✈️',name:'airplane'},{emoji:'🚲',name:'bicycle'},{emoji:'🏠',name:'house'},{emoji:'🏡',name:'house with garden'},{emoji:'🏥',name:'hospital'},{emoji:'🏫',name:'school'},{emoji:'💻',name:'laptop'},{emoji:'📱',name:'mobile phone'},{emoji:'☎️',name:'telephone'},{emoji:'📞',name:'telephone receiver'},{emoji:'📷',name:'camera'},{emoji:'🎧',name:'headphone'},{emoji:'🔔',name:'bell'},{emoji:'🔒',name:'locked'},{emoji:'🔑',name:'key'}];
const allReactionEmojis=Array.from(new Map(commonEmojis.map(item=>[item.emoji,item])).values());
const messageQuickReactions=['👍','❤️','😂','😮','🙏','😢','🎉','🔥'];
const AUTH_COPY:Record<string,Record<string,string>>={
 en:{selectLanguage:'Select language',chooseLanguage:'Choose your language',account:'VicPro account',description:'VicPro Phone is an accessible communication app for private messages and internet voice and video calls. Create a VicPro account to find people, start conversations and stay connected.',signInHeading:'Sign in to your VicPro account',identity:'Email address or phone number',identityPlaceholder:'Email address or phone number',password:'Password',signIn:'Sign in',pleaseWait:'Please wait…',createAccount:'Create account',createHeading:'Create your VicPro account',createDescription:'Enter your details below. After you create your account, confirm your email address and then sign in.',yourName:'Your name',emailAddress:'Email address',newPassword:'Create password',confirmPassword:'Confirm password',backToSignIn:'Back to sign in',phoneHint:'For phone sign-in, use a previously verified VicPro phone number in international format, such as +254712345678. New accounts are created with email; registering new phone numbers requires SMS verification.',forgotPassword:'Forgot password?'},
 sw:{selectLanguage:'Chagua lugha',chooseLanguage:'Chagua lugha unayotaka',account:'Akaunti ya VicPro',description:'VicPro Phone ni programu ya mawasiliano inayofikika kwa ujumbe wa faragha na simu za sauti na video kupitia intaneti. Fungua akaunti ya VicPro ili kupata watu na kuwasiliana nao.',signInHeading:'Ingia kwenye akaunti yako ya VicPro',identity:'Barua pepe au nambari ya simu',identityPlaceholder:'Barua pepe au simu',password:'Nenosiri',signIn:'Ingia',pleaseWait:'Subiri…',createAccount:'Fungua akaunti',createHeading:'Fungua akaunti yako ya VicPro',createDescription:'Weka maelezo yako hapa chini. Baada ya kufungua akaunti, thibitisha barua pepe yako kisha uingie.',yourName:'Jina lako',emailAddress:'Barua pepe',newPassword:'Tengeneza nenosiri',confirmPassword:'Thibitisha nenosiri',backToSignIn:'Rudi kuingia',phoneHint:'Kwa kuingia kwa simu, tumia nambari ya VicPro iliyothibitishwa yenye msimbo wa nchi, kwa mfano +254712345678.',forgotPassword:'Umesahau nenosiri?'},
 fr:{selectLanguage:'Choisir la langue',chooseLanguage:'Choisissez votre langue',account:'Compte VicPro',description:'VicPro Phone est une application de communication accessible pour les messages privés et les appels audio et vidéo sur Internet. Créez un compte VicPro pour trouver des personnes et rester en contact.',signInHeading:'Connectez-vous à votre compte VicPro',identity:'Adresse e-mail ou numéro de téléphone',identityPlaceholder:'Adresse e-mail ou téléphone',password:'Mot de passe',signIn:'Se connecter',pleaseWait:'Veuillez patienter…',createAccount:'Créer un compte',createHeading:'Créer votre compte VicPro',createDescription:'Saisissez vos informations ci-dessous. Confirmez votre adresse e-mail après la création du compte, puis connectez-vous.',yourName:'Votre nom',emailAddress:'Adresse e-mail',newPassword:'Créer un mot de passe',confirmPassword:'Confirmer le mot de passe',backToSignIn:'Retour à la connexion',phoneHint:'Pour vous connecter par téléphone, utilisez un numéro VicPro déjà vérifié au format international.',forgotPassword:'Mot de passe oublié ?'},
 es:{selectLanguage:'Seleccionar idioma',chooseLanguage:'Elige tu idioma',account:'Cuenta de VicPro',description:'VicPro Phone es una aplicación de comunicación accesible para mensajes privados y llamadas de voz y vídeo por Internet. Crea una cuenta de VicPro para encontrar personas y mantenerte conectado.',signInHeading:'Inicia sesión en tu cuenta de VicPro',identity:'Correo electrónico o número de teléfono',identityPlaceholder:'Correo electrónico o teléfono',password:'Contraseña',signIn:'Iniciar sesión',pleaseWait:'Espera…',createAccount:'Crear cuenta',createHeading:'Crear tu cuenta de VicPro',createDescription:'Introduce tus datos. Después de crear la cuenta, confirma tu correo electrónico e inicia sesión.',yourName:'Tu nombre',emailAddress:'Correo electrónico',newPassword:'Crear contraseña',confirmPassword:'Confirmar contraseña',backToSignIn:'Volver a iniciar sesión',phoneHint:'Para iniciar sesión con teléfono, usa un número de VicPro verificado en formato internacional.'},
 de:{selectLanguage:'Sprache auswählen',chooseLanguage:'Wähle deine Sprache',account:'VicPro-Konto',description:'VicPro Phone ist eine barrierefreie Kommunikations-App für private Nachrichten sowie Sprach- und Videoanrufe über das Internet. Erstelle ein VicPro-Konto, um Personen zu finden und in Kontakt zu bleiben.',signInHeading:'Bei deinem VicPro-Konto anmelden',identity:'E-Mail-Adresse oder Telefonnummer',identityPlaceholder:'E-Mail-Adresse oder Telefonnummer',password:'Passwort',signIn:'Anmelden',pleaseWait:'Bitte warten…',createAccount:'Konto erstellen',createHeading:'Dein VicPro-Konto erstellen',createDescription:'Gib deine Daten ein. Bestätige nach der Erstellung deine E-Mail-Adresse und melde dich an.',yourName:'Dein Name',emailAddress:'E-Mail-Adresse',newPassword:'Passwort erstellen',confirmPassword:'Passwort bestätigen',backToSignIn:'Zurück zur Anmeldung',phoneHint:'Für die Anmeldung per Telefon benötigst du eine zuvor verifizierte VicPro-Nummer im internationalen Format.'},
 nl:{selectLanguage:'Taal selecteren',chooseLanguage:'Kies je taal',account:'VicPro-account',description:'VicPro Phone is een toegankelijke communicatie-app voor privéberichten en internetstem- en videogesprekken. Maak een VicPro-account om mensen te vinden en verbonden te blijven.',signInHeading:'Meld je aan bij je VicPro-account',identity:'E-mailadres of telefoonnummer',identityPlaceholder:'E-mailadres of telefoonnummer',password:'Wachtwoord',signIn:'Aanmelden',pleaseWait:'Even geduld…',createAccount:'Account maken',createHeading:'Je VicPro-account maken',createDescription:'Vul hieronder je gegevens in. Bevestig na het aanmaken je e-mailadres en meld je aan.',yourName:'Je naam',emailAddress:'E-mailadres',newPassword:'Wachtwoord maken',confirmPassword:'Wachtwoord bevestigen',backToSignIn:'Terug naar aanmelden',phoneHint:'Gebruik voor aanmelden met telefoon een eerder geverifieerd VicPro-nummer in internationaal formaat.'},
 fi:{selectLanguage:'Valitse kieli',chooseLanguage:'Valitse käyttökielesi',account:'VicPro-tili',description:'VicPro Phone on helppokäyttöinen viestintäsovellus yksityisviesteihin sekä internetin ääni- ja videopuheluihin. Luo VicPro-tili löytääksesi ihmisiä ja pysyäksesi yhteydessä.',signInHeading:'Kirjaudu VicPro-tilillesi',identity:'Sähköpostiosoite tai puhelinnumero',identityPlaceholder:'Sähköpostiosoite tai puhelinnumero',password:'Salasana',signIn:'Kirjaudu sisään',pleaseWait:'Odota…',createAccount:'Luo tili',createHeading:'Luo VicPro-tilisi',createDescription:'Syötä tietosi alle. Vahvista sähköpostiosoitteesi tilin luomisen jälkeen ja kirjaudu sisään.',yourName:'Nimesi',emailAddress:'Sähköpostiosoite',newPassword:'Luo salasana',confirmPassword:'Vahvista salasana',backToSignIn:'Takaisin kirjautumiseen',phoneHint:'Puhelimella kirjautumiseen tarvitset aiemmin vahvistetun VicPro-numeron kansainvälisessä muodossa.'}
};
const SUPPORTED_LANGUAGES=[{code:'en',label:'English'},{code:'sw',label:'Kiswahili'},{code:'fr',label:'Français'},{code:'es',label:'Español'},{code:'de',label:'Deutsch'},{code:'nl',label:'Nederlands'},{code:'fi',label:'Suomi (Finnish)'}] as const;
const SUPPORTED_LANGUAGE_CODES=SUPPORTED_LANGUAGES.map(item=>item.code);
const AUTH_EXTRA_COPY:Record<string,Record<string,string>>={
 en:{identityAny:'Email address, phone number or VicPro ID',identityHelp:'Use the same account password with your email address, phone number or VicPro ID.',showPassword:'Show password',continueGoogle:'Continue with Google',aboutApp:'ABOUT THE APP',ownerHeading:'VicPro Phone — communication that brings people closer',ownerDescription:'VicPro Phone is created by Victor Bett to make everyday communication simpler and more accessible. It brings private messages, voice and video calls, group conversations, shared media and AI assistance together in one place.',ownerNote:'Victor’s personal story and the inspiration behind VicPro Phone will be shared here when he adds his own words.',supportTitle:'Contact Support',supportInstruction:'For help, suggestions or to report a problem with VicPro Phone, please email us at',or:'or',downloadHeading:'Download VicPro Phone',downloadPc:'Download VicPro Phone for PC',downloadAndroid:'Download VicPro Phone for Android (APK)',androidDownloadNote:'The Android APK is a test build. Future updates may require installing over the previous version.',supportAutomaticNote:'We will review your message and respond as soon as possible. An automatic email acknowledgement is not enabled yet.',recoveryTitle:'Recover your VicPro account',recoveryIntro:'Enter your account email. VicPro will send a password reset link. Open it on this device to return here and choose a new password.',emailLabel:'Email address',sendReset:'Send password reset link',resetSent:'A password reset link has been requested. Check your inbox and spam folder, then open the link to return to VicPro.',backSignIn:'Back to sign in',newPasswordTitle:'Choose a new password',newPasswordIntro:'Your password reset link has been verified. Enter and confirm your new password, then save it.',newPasswordLabel:'New password',confirmNewPassword:'Confirm new password',saveNewPassword:'Save new password',passwordRule:'Password must be at least eight characters and include at least one letter and one number.'},
 sw:{identityAny:'Barua pepe, nambari ya simu au Kitambulisho cha VicPro',identityHelp:'Tumia nenosiri lilelile la akaunti yako pamoja na barua pepe, nambari ya simu au Kitambulisho cha VicPro.',showPassword:'Onyesha nenosiri',continueGoogle:'Endelea kwa kutumia Google',aboutApp:'KUHUSU PROGRAMU',ownerHeading:'VicPro Phone — mawasiliano yanayowaleta watu karibu',ownerDescription:'VicPro Phone imeundwa na Victor Bett ili kurahisisha mawasiliano ya kila siku na kuyafanya yafikiwe na watu wengi zaidi. Inaunganisha ujumbe wa faragha, simu za sauti na video, mazungumzo ya vikundi, midia inayoshirikiwa na msaada wa AI katika sehemu moja.',ownerNote:'Hadithi binafsi ya Victor na sababu iliyomchochea kuunda VicPro Phone itaongezwa hapa atakaposhiriki maneno yake mwenyewe.',supportTitle:'Wasiliana na Usaidizi',supportInstruction:'Kwa msaada, mapendekezo au kuripoti tatizo kuhusu VicPro Phone, tafadhali tutumie barua pepe kupitia',or:'au',downloadHeading:'Pakua VicPro Phone',downloadPc:'Pakua VicPro Phone kwa Kompyuta',downloadAndroid:'Pakua VicPro Phone kwa Android (APK)',androidDownloadNote:'APK ya Android ni toleo la majaribio. Masasisho yajayo yanaweza kuhitaji kusakinishwa juu ya toleo la awali.',supportAutomaticNote:'Tutapitia ujumbe wako na kujibu haraka iwezekanavyo. Ujumbe wa kiotomatiki wa kuthibitisha kupokea barua pepe bado haujawezeshwa.',recoveryTitle:'Rejesha akaunti yako ya VicPro',recoveryIntro:'Weka barua pepe ya akaunti yako. VicPro itatuma kiungo cha kubadilisha nenosiri. Fungua kiungo hicho kwenye kifaa hiki ili urudi hapa na kuweka nenosiri jipya.',emailLabel:'Anwani ya barua pepe',sendReset:'Tuma kiungo cha kubadilisha nenosiri',resetSent:'Ombi la kiungo cha kubadilisha nenosiri limetumwa. Angalia kikasha chako na folda ya barua taka, kisha fungua kiungo ili urudi VicPro.',backSignIn:'Rudi kwenye kuingia',newPasswordTitle:'Chagua nenosiri jipya',newPasswordIntro:'Kiungo cha kubadilisha nenosiri kimethibitishwa. Weka nenosiri jipya na ulithibitishe, kisha ulisave.',newPasswordLabel:'Nenosiri jipya',confirmNewPassword:'Thibitisha nenosiri jipya',saveNewPassword:'Hifadhi nenosiri jipya',passwordRule:'Nenosiri lazima liwe na angalau herufi nane, likiwa na angalau herufi moja na nambari moja.'},
 fr:{identityAny:'Adresse e-mail, numéro de téléphone ou identifiant VicPro',identityHelp:'Utilisez le même mot de passe avec votre adresse e-mail, votre numéro de téléphone ou votre identifiant VicPro.',showPassword:'Afficher le mot de passe',continueGoogle:'Continuer avec Google',aboutApp:'À PROPOS DE L’APPLICATION',ownerHeading:'VicPro Phone — une communication qui rapproche les personnes',ownerDescription:'VicPro Phone a été créé par Victor Bett pour simplifier les communications quotidiennes et les rendre plus accessibles. Il réunit les messages privés, les appels audio et vidéo, les groupes, les médias partagés et l’assistance IA.',ownerNote:'L’histoire personnelle de Victor et l’inspiration de VicPro Phone seront ajoutées ici lorsqu’il partagera ses propres mots.',supportTitle:'Contacter le support',supportInstruction:'Pour obtenir de l’aide, proposer une amélioration ou signaler un problème, écrivez-nous à',or:'ou',downloadHeading:'Télécharger VicPro Phone',downloadPc:'Télécharger VicPro Phone pour PC',downloadAndroid:'Télécharger VicPro Phone pour Android (APK)',androidDownloadNote:'L’APK Android est une version de test. Les futures mises à jour pourront nécessiter l’installation sur la version précédente.',supportAutomaticNote:'Nous examinerons votre message et répondrons dès que possible. L’accusé de réception automatique par e-mail n’est pas encore activé.',recoveryTitle:'Récupérer votre compte VicPro',recoveryIntro:'Saisissez l’adresse e-mail de votre compte. VicPro enverra un lien de réinitialisation. Ouvrez-le sur cet appareil pour revenir ici et choisir un nouveau mot de passe.',emailLabel:'Adresse e-mail',sendReset:'Envoyer le lien de réinitialisation',resetSent:'Un lien de réinitialisation a été demandé. Vérifiez votre boîte de réception et les courriers indésirables, puis ouvrez le lien pour revenir à VicPro.',backSignIn:'Retour à la connexion',newPasswordTitle:'Choisir un nouveau mot de passe',newPasswordIntro:'Votre lien de réinitialisation a été vérifié. Saisissez et confirmez votre nouveau mot de passe, puis enregistrez-le.',newPasswordLabel:'Nouveau mot de passe',confirmNewPassword:'Confirmer le nouveau mot de passe',saveNewPassword:'Enregistrer le nouveau mot de passe',passwordRule:'Le mot de passe doit contenir au moins huit caractères, dont au moins une lettre et un chiffre.'},
 es:{identityAny:'Correo electrónico, teléfono o ID de VicPro',identityHelp:'Usa la misma contraseña de tu cuenta con tu correo electrónico, teléfono o ID de VicPro.',showPassword:'Mostrar contraseña',continueGoogle:'Continuar con Google',aboutApp:'ACERCA DE LA APLICACIÓN',ownerHeading:'VicPro Phone — comunicación que acerca a las personas',ownerDescription:'VicPro Phone fue creado por Victor Bett para simplificar la comunicación diaria y hacerla más accesible. Reúne mensajes privados, llamadas de voz y vídeo, grupos, contenido compartido y asistencia de IA en un solo lugar.',ownerNote:'La historia personal de Victor y la inspiración de VicPro Phone se añadirán aquí cuando comparta sus propias palabras.',supportTitle:'Contactar con soporte',supportInstruction:'Para obtener ayuda, compartir sugerencias o informar de un problema, escríbenos a',or:'o',downloadHeading:'Descargar VicPro Phone',downloadPc:'Descargar VicPro Phone para PC',downloadAndroid:'Descargar VicPro Phone para Android (APK)',androidDownloadNote:'El APK de Android es una versión de prueba. Las futuras actualizaciones podrían requerir instalarla sobre la versión anterior.',supportAutomaticNote:'Revisaremos tu mensaje y responderemos lo antes posible. La confirmación automática por correo aún no está activada.',recoveryTitle:'Recuperar tu cuenta de VicPro',recoveryIntro:'Introduce el correo electrónico de tu cuenta. VicPro enviará un enlace para restablecer la contraseña. Ábrelo en este dispositivo para volver aquí y elegir una nueva contraseña.',emailLabel:'Correo electrónico',sendReset:'Enviar enlace para restablecer la contraseña',resetSent:'Se ha solicitado un enlace para restablecer la contraseña. Revisa la bandeja de entrada y el correo no deseado, y abre el enlace para volver a VicPro.',backSignIn:'Volver a iniciar sesión',newPasswordTitle:'Elegir una nueva contraseña',newPasswordIntro:'Se ha verificado el enlace para restablecer la contraseña. Introduce y confirma tu nueva contraseña y guárdala.',newPasswordLabel:'Nueva contraseña',confirmNewPassword:'Confirmar nueva contraseña',saveNewPassword:'Guardar nueva contraseña',passwordRule:'La contraseña debe tener al menos ocho caracteres e incluir al menos una letra y un número.'},
 de:{identityAny:'E-Mail-Adresse, Telefonnummer oder VicPro-ID',identityHelp:'Verwende dasselbe Kontopasswort mit deiner E-Mail-Adresse, Telefonnummer oder VicPro-ID.',showPassword:'Passwort anzeigen',continueGoogle:'Mit Google fortfahren',aboutApp:'ÜBER DIE APP',ownerHeading:'VicPro Phone — Kommunikation, die Menschen verbindet',ownerDescription:'VicPro Phone wurde von Victor Bett entwickelt, um die tägliche Kommunikation einfacher und barrierefreier zu machen. Private Nachrichten, Sprach- und Videoanrufe, Gruppen, geteilte Medien und KI-Unterstützung kommen an einem Ort zusammen.',ownerNote:'Victors persönliche Geschichte und die Inspiration für VicPro Phone werden hier ergänzt, sobald er seine eigenen Worte teilt.',supportTitle:'Support kontaktieren',supportInstruction:'Bei Fragen, Vorschlägen oder Problemen mit VicPro Phone schreibe uns bitte an',or:'oder',downloadHeading:'VicPro Phone herunterladen',downloadPc:'VicPro Phone für PC herunterladen',downloadAndroid:'VicPro Phone für Android herunterladen (APK)',androidDownloadNote:'Die Android-APK ist eine Testversion. Für künftige Updates kann eine Installation über der vorherigen Version erforderlich sein.',supportAutomaticNote:'Wir prüfen deine Nachricht und antworten so bald wie möglich. Eine automatische Eingangsbestätigung per E-Mail ist noch nicht aktiviert.',recoveryTitle:'VicPro-Konto wiederherstellen',recoveryIntro:'Gib die E-Mail-Adresse deines Kontos ein. VicPro sendet einen Link zum Zurücksetzen des Passworts. Öffne ihn auf diesem Gerät, um hierher zurückzukehren und ein neues Passwort festzulegen.',emailLabel:'E-Mail-Adresse',sendReset:'Link zum Zurücksetzen senden',resetSent:'Ein Link zum Zurücksetzen des Passworts wurde angefordert. Prüfe deinen Posteingang und Spam-Ordner und öffne den Link, um zu VicPro zurückzukehren.',backSignIn:'Zurück zur Anmeldung',newPasswordTitle:'Neues Passwort auswählen',newPasswordIntro:'Der Link zum Zurücksetzen wurde bestätigt. Gib dein neues Passwort ein, bestätige es und speichere es.',newPasswordLabel:'Neues Passwort',confirmNewPassword:'Neues Passwort bestätigen',saveNewPassword:'Neues Passwort speichern',passwordRule:'Das Passwort muss mindestens acht Zeichen sowie mindestens einen Buchstaben und eine Zahl enthalten.'},
 nl:{identityAny:'E-mailadres, telefoonnummer of VicPro-ID',identityHelp:'Gebruik hetzelfde accountwachtwoord met je e-mailadres, telefoonnummer of VicPro-ID.',showPassword:'Wachtwoord tonen',continueGoogle:'Doorgaan met Google',aboutApp:'OVER DE APP',ownerHeading:'VicPro Phone — communicatie die mensen dichter bij elkaar brengt',ownerDescription:'VicPro Phone is gemaakt door Victor Bett om dagelijkse communicatie eenvoudiger en toegankelijker te maken. Privéberichten, spraak- en videogesprekken, groepen, gedeelde media en AI-hulp komen samen op één plek.',ownerNote:'Victors persoonlijke verhaal en de inspiratie achter VicPro Phone worden hier toegevoegd zodra hij zijn eigen woorden deelt.',supportTitle:'Contact opnemen met support',supportInstruction:'Voor hulp, suggesties of het melden van een probleem met VicPro Phone kun je ons mailen op',or:'of',downloadHeading:'VicPro Phone downloaden',downloadPc:'VicPro Phone voor pc downloaden',downloadAndroid:'VicPro Phone voor Android downloaden (APK)',androidDownloadNote:'De Android-APK is een testversie. Voor toekomstige updates kan installatie over de vorige versie nodig zijn.',supportAutomaticNote:'We bekijken je bericht en reageren zo snel mogelijk. Een automatische ontvangstbevestiging per e-mail is nog niet ingeschakeld.',recoveryTitle:'Je VicPro-account herstellen',recoveryIntro:'Voer het e-mailadres van je account in. VicPro stuurt een link om je wachtwoord opnieuw in te stellen. Open deze op dit apparaat om terug te keren en een nieuw wachtwoord te kiezen.',emailLabel:'E-mailadres',sendReset:'Link voor wachtwoordherstel verzenden',resetSent:'Er is een link voor wachtwoordherstel aangevraagd. Controleer je inbox en spammap en open de link om terug te keren naar VicPro.',backSignIn:'Terug naar aanmelden',newPasswordTitle:'Een nieuw wachtwoord kiezen',newPasswordIntro:'De link voor wachtwoordherstel is geverifieerd. Voer je nieuwe wachtwoord in, bevestig het en sla het op.',newPasswordLabel:'Nieuw wachtwoord',confirmNewPassword:'Nieuw wachtwoord bevestigen',saveNewPassword:'Nieuw wachtwoord opslaan',passwordRule:'Het wachtwoord moet minstens acht tekens bevatten, met minstens één letter en één cijfer.'},
 fi:{identityAny:'Sähköpostiosoite, puhelinnumero tai VicPro-tunnus',identityHelp:'Käytä samaa tilin salasanaa sähköpostiosoitteesi, puhelinnumerosi tai VicPro-tunnuksesi kanssa.',showPassword:'Näytä salasana',continueGoogle:'Jatka Googlella',aboutApp:'TIETOJA SOVELLUKSESTA',ownerHeading:'VicPro Phone — viestintää, joka tuo ihmiset lähemmäs toisiaan',ownerDescription:'Victor Bett loi VicPro Phonen helpottamaan päivittäistä viestintää ja parantamaan sen saavutettavuutta. Yksityisviestit, ääni- ja videopuhelut, ryhmät, jaettu media ja tekoälyapu ovat samassa paikassa.',ownerNote:'Victorin henkilökohtainen tarina ja VicPro Phonen idea lisätään tähän, kun hän jakaa omat sanansa.',supportTitle:'Ota yhteyttä tukeen',supportInstruction:'Jos tarvitset apua, haluat antaa ehdotuksen tai ilmoittaa ongelmasta, lähetä meille sähköpostia osoitteeseen',or:'tai',downloadHeading:'Lataa VicPro Phone',downloadPc:'Lataa VicPro Phone tietokoneelle',downloadAndroid:'Lataa VicPro Phone Androidille (APK)',androidDownloadNote:'Android APK on testiversio. Tulevat päivitykset saattavat edellyttää asentamista aiemman version päälle.',supportAutomaticNote:'Tarkistamme viestisi ja vastaamme mahdollisimman pian. Automaattista sähköpostivahvistusta ei ole vielä otettu käyttöön.',recoveryTitle:'Palauta VicPro-tilisi',recoveryIntro:'Kirjoita tilisi sähköpostiosoite. VicPro lähettää salasanan palautuslinkin. Avaa se tällä laitteella palataksesi tänne ja valitaksesi uuden salasanan.',emailLabel:'Sähköpostiosoite',sendReset:'Lähetä salasanan palautuslinkki',resetSent:'Salasanan palautuslinkkiä on pyydetty. Tarkista saapuneet viestit ja roskaposti ja avaa linkki palataksesi VicProhon.',backSignIn:'Takaisin kirjautumiseen',newPasswordTitle:'Valitse uusi salasana',newPasswordIntro:'Salasanan palautuslinkki on vahvistettu. Anna ja vahvista uusi salasana ja tallenna se.',newPasswordLabel:'Uusi salasana',confirmNewPassword:'Vahvista uusi salasana',saveNewPassword:'Tallenna uusi salasana',passwordRule:'Salasanassa on oltava vähintään kahdeksan merkkiä, vähintään yksi kirjain ja yksi numero.'}
};
const AUTH_UI_COPY:Record<string,Record<string,string>>={
 en:{skipContent:'Skip to main content',creatingAccount:'Creating account…',installApp:'Install VicPro Phone',googleSignInLabel:'Google sign-in'},
 sw:{skipContent:'Ruka hadi maudhui makuu',creatingAccount:'Inafungua akaunti…',installApp:'Sakinisha VicPro Phone',googleSignInLabel:'Kuingia kwa Google'},
 fr:{skipContent:'Passer au contenu principal',creatingAccount:'Création du compte…',installApp:'Installer VicPro Phone',googleSignInLabel:'Connexion avec Google'},
 es:{skipContent:'Saltar al contenido principal',creatingAccount:'Creando la cuenta…',installApp:'Instalar VicPro Phone',googleSignInLabel:'Inicio de sesión con Google'},
 de:{skipContent:'Zum Hauptinhalt springen',creatingAccount:'Konto wird erstellt…',installApp:'VicPro Phone installieren',googleSignInLabel:'Anmeldung mit Google'},
 nl:{skipContent:'Naar de hoofdinhoud gaan',creatingAccount:'Account wordt aangemaakt…',installApp:'VicPro Phone installeren',googleSignInLabel:'Inloggen met Google'},
 fi:{skipContent:'Siirry pääsisältöön',creatingAccount:'Tiliä luodaan…',installApp:'Asenna VicPro Phone',googleSignInLabel:'Kirjaudu Googlella'}
};
const LANGUAGE_MENU_COPY:Record<string,Record<string,string>>={
 en:{menuItem:'Language menu',title:'Language menu',description:'Choose the language used by VicPro Phone. Your choice takes effect immediately and is saved to your VicPro account.',fieldLabel:'App language',saving:'Saving your language preference…',saved:'Language changed and saved to your VicPro account.',saveFailed:'The language changed on this device, but could not be saved to your account. Check your connection and try again.',close:'Close'},
 sw:{menuItem:'Menyu ya lugha',title:'Menyu ya lugha',description:'Chagua lugha ya kutumia katika VicPro Phone. Mabadiliko yataanza mara moja na lugha itahifadhiwa kwenye akaunti yako ya VicPro.',fieldLabel:'Lugha ya programu',saving:'Inahifadhi chaguo lako la lugha…',saved:'Lugha imebadilishwa na kuhifadhiwa kwenye akaunti yako ya VicPro.',saveFailed:'Lugha imebadilishwa kwenye kifaa hiki, lakini haikuweza kuhifadhiwa kwenye akaunti yako. Angalia muunganisho wako ujaribu tena.',close:'Funga'},
 fr:{menuItem:'Menu de langue',title:'Menu de langue',description:'Choisissez la langue utilisée dans VicPro Phone. Votre choix prend effet immédiatement et est enregistré sur votre compte VicPro.',fieldLabel:'Langue de l’application',saving:'Enregistrement de votre préférence linguistique…',saved:'La langue a été modifiée et enregistrée sur votre compte VicPro.',saveFailed:'La langue a changé sur cet appareil, mais n’a pas pu être enregistrée sur votre compte. Vérifiez votre connexion et réessayez.',close:'Fermer'},
 es:{menuItem:'Menú de idioma',title:'Menú de idioma',description:'Elige el idioma de VicPro Phone. El cambio se aplica inmediatamente y se guarda en tu cuenta de VicPro.',fieldLabel:'Idioma de la aplicación',saving:'Guardando tu preferencia de idioma…',saved:'El idioma se ha cambiado y guardado en tu cuenta de VicPro.',saveFailed:'El idioma cambió en este dispositivo, pero no se pudo guardar en tu cuenta. Comprueba la conexión e inténtalo de nuevo.',close:'Cerrar'},
 de:{menuItem:'Sprachmenü',title:'Sprachmenü',description:'Wähle die Sprache für VicPro Phone. Deine Auswahl gilt sofort und wird in deinem VicPro-Konto gespeichert.',fieldLabel:'App-Sprache',saving:'Deine Spracheinstellung wird gespeichert…',saved:'Die Sprache wurde geändert und in deinem VicPro-Konto gespeichert.',saveFailed:'Die Sprache wurde auf diesem Gerät geändert, konnte aber nicht in deinem Konto gespeichert werden. Prüfe deine Verbindung und versuche es erneut.',close:'Schließen'},
 nl:{menuItem:'Taalmenu',title:'Taalmenu',description:'Kies de taal voor VicPro Phone. Je keuze wordt direct toegepast en opgeslagen in je VicPro-account.',fieldLabel:'Apptaal',saving:'Je taalvoorkeur wordt opgeslagen…',saved:'De taal is gewijzigd en opgeslagen in je VicPro-account.',saveFailed:'De taal is op dit apparaat gewijzigd, maar kon niet in je account worden opgeslagen. Controleer je verbinding en probeer het opnieuw.',close:'Sluiten'},
 fi:{menuItem:'Kielivalikko',title:'Kielivalikko',description:'Valitse VicPro Phonen käyttökieli. Valinta tulee voimaan heti ja tallentuu VicPro-tilillesi.',fieldLabel:'Sovelluksen kieli',saving:'Tallennetaan kieliasetusta…',saved:'Kieli on vaihdettu ja tallennettu VicPro-tilillesi.',saveFailed:'Kieli vaihtui tällä laitteella, mutta sitä ei voitu tallentaa tilillesi. Tarkista yhteys ja yritä uudelleen.',close:'Sulje'}
};
const ASSISTANT_QUICK_EMOJIS=['😀','😊','😂','❤️','👍','🙏','🎉','🔥','😎','🤔','🥰','💯'];
const ASSISTANT_SPEECH_LANGUAGE:Record<string,string>={en:'en-KE',sw:'sw-KE',fr:'fr-FR',es:'es-ES',de:'de-DE',nl:'nl-NL',fi:'fi-FI'};
function assistantVoiceLanguageLabel(locale:string):string{
 try{return new Intl.DisplayNames([locale],{type:'language'}).of(locale)||locale;}catch{return locale;}
}
function assistantWantsFile(text:string):boolean{
 const creation=/\b(?:write|create|generate|make|prepare|draft|produce|build)\b[\s\S]{0,160}\b(?:story|document|report|letter|essay|poem|resume|cv|invoice|plan|worksheet|spreadsheet|file|script|proposal|presentation|csv|json|html|pdf|audiobook|audio book|narration|voice over|dj drop)\b/i;
 const download=/\b(?:download|save)\b[\s\S]{0,120}\b(?:story|document|report|letter|essay|poem|file|spreadsheet|presentation)\b/i;
 return creation.test(text)||download.test(text);
}
function normalizeAssistantArtifact(value:any):AssistantArtifact|null{
 if(!value||typeof value.content!=='string'||!value.content.trim())return null;
 const formats=['txt','md','csv','json','html','pdf'];
 const format=formats.includes(String(value.format).toLowerCase())?String(value.format).toLowerCase() as AssistantArtifact['format']:'txt';
 let fileName=(typeof value.fileName==='string'?value.fileName:'vicpro-ai-file.'+format).replace(/[\\/:*?"<>|]/g,'-').trim().slice(0,100);
 if(!fileName)fileName='vicpro-ai-file.'+format;
 if(!fileName.toLowerCase().endsWith('.'+format))fileName+='.'+format;
 return {fileName,format,content:value.content.slice(0,100000)};
}
function detectAssistantSpeechLanguage(text:string,fallback='en'):string{
 const normalized=text.toLocaleLowerCase();
 const tokens=normalized.match(/[a-zÀ-ÿ]+/gu)||[];
 const strong:Record<string,Set<string>>={
  sw:new Set('habari asante tafadhali karibu vizuri unaweza unaweza kufanya unaweza kusema unaweza kusaidia ninaweza unaweza nini pole ndiyo hapana kesho leo jana sasa baadaye jambo rafiki pamoja pamoja na kwa sababu lakini sana yangu yako yake yetu yenu yao wetu wangu wako wako wao sisi mimi wewe ninyi ni si na kwa katika kama kwamba pia bado hii hiyo hizi hizo hivi hivyo hapa pale wapi lini gani vipi watu mtu watoto mtoto nyumba nyumbani chakula maji kazi lugha ujumbe ujumbe huu majibu jibu barua pepe simu sauti wakati kila kila mtu wote yote sana kweli kabisa tafadhali naomba samahani pole asubuhi mchana jioni usiku leo kesho jana wiki mwezi mwaka nzuri mzuri vizuri vibaya kubwa ndogo mpya zamani anasema alisema amesema nasema ninasema ninaandika ninauliza ninahitaji ninataka tunataka tunahitaji wanataka anataka anaweza wanaweza unaweza unafanya unafikiri unaelewa kuelewa kueleza kusema sema soma kusoma kuandika kufanya kuwa kwenda kuja kula kunywa kupenda kupenda kwako kwangu kwake kwetu kwenu yao zetu zenu wao sisi ninyi mimi wewe'.split(' ')),
  fr:new Set('bonjour merci bonsoir salut bienvenue veuillez pourquoi comment maintenant aujourd hui demain parce que avec vous nous votre pouvez suis sommes sont cette cela alors très aussi'.split(' ')),
  es:new Set('hola gracias buenos buenas por favor mañana porque cómo estás eres estoy somos ustedes vosotros también entonces hasta luego ayuda puedo quieres'.split(' ')),
  de:new Set('hallo danke bitte guten morgen guten abend warum wie heute morgen morgen weil ich du wir sie nicht und ist sind haben können bitte'.split(' ')),
  nl:new Set('hallo bedankt dankjewel graag alsjeblieft waarom hoe vandaag morgen omdat ik jij jullie niet het een zijn hebben kunnen'.split(' ')),
  fi:new Set('hei kiitos moi hyvää huomenta näkemiin miksi miten tänään huomenna koska minä sinä olemme ovat tämä voitko tarvitsen'.split(' ')),
  en:new Set('hello thanks thank you please how what where when why are you your this that with have will can would should the and is was were'.split(' '))
 };
 const scores:Record<string,number>={en:0,sw:0,fr:0,es:0,de:0,nl:0,fi:0};
 for(const token of tokens){for(const code of Object.keys(strong)){if(strong[code].has(token))scores[code]+=2;}}
 if(/[¿¡ñáéíóú]/i.test(text))scores.es+=4;
 if(/[àâçèêëîïôùûüÿœ]/i.test(text))scores.fr+=3;
 if(/[ß]/i.test(text)||/[äöü]/i.test(text)&&/\b(ich|nicht|und|der|die|das|ist|mit)\b/i.test(text))scores.de+=4;
 if(/[å]/i.test(text)||/[äö]/i.test(text)&&/\b(olen|että|miten|kiitos|minä|sinä|tämä)\b/i.test(text))scores.fi+=4;
 const ordered=Object.entries(scores).sort((a,b)=>b[1]-a[1]);
 return ordered[0][1]>=2?ordered[0][0]:fallback;
}


const PHONE_COUNTRIES=[
 {iso:'KE',name:'Kenya',dial:'254',stripZero:true},{iso:'TZ',name:'Tanzania',dial:'255',stripZero:true},{iso:'UG',name:'Uganda',dial:'256',stripZero:true},{iso:'RW',name:'Rwanda',dial:'250',stripZero:true},{iso:'BI',name:'Burundi',dial:'257',stripZero:true},{iso:'SS',name:'South Sudan',dial:'211',stripZero:true},{iso:'ET',name:'Ethiopia',dial:'251',stripZero:true},{iso:'SO',name:'Somalia',dial:'252',stripZero:true},{iso:'ZA',name:'South Africa',dial:'27',stripZero:true},{iso:'NG',name:'Nigeria',dial:'234',stripZero:true},{iso:'GH',name:'Ghana',dial:'233',stripZero:true},{iso:'EG',name:'Egypt',dial:'20',stripZero:true},{iso:'DZ',name:'Algeria',dial:'213',stripZero:true},{iso:'AO',name:'Angola',dial:'244',stripZero:true},{iso:'BW',name:'Botswana',dial:'267',stripZero:true},{iso:'CM',name:'Cameroon',dial:'237',stripZero:true},{iso:'CI',name:'Côte d’Ivoire',dial:'225',stripZero:true},{iso:'CD',name:'DR Congo',dial:'243',stripZero:true},{iso:'DJ',name:'Djibouti',dial:'253',stripZero:true},{iso:'ER',name:'Eritrea',dial:'291',stripZero:true},{iso:'SZ',name:'Eswatini',dial:'268',stripZero:true},{iso:'GM',name:'Gambia',dial:'220',stripZero:true},{iso:'GN',name:'Guinea',dial:'224',stripZero:true},{iso:'LR',name:'Liberia',dial:'231',stripZero:true},{iso:'LY',name:'Libya',dial:'218',stripZero:true},{iso:'MG',name:'Madagascar',dial:'261',stripZero:true},{iso:'MW',name:'Malawi',dial:'265',stripZero:true},{iso:'MU',name:'Mauritius',dial:'230',stripZero:true},{iso:'MA',name:'Morocco',dial:'212',stripZero:true},{iso:'MZ',name:'Mozambique',dial:'258',stripZero:true},{iso:'NA',name:'Namibia',dial:'264',stripZero:true},{iso:'SN',name:'Senegal',dial:'221',stripZero:true},{iso:'SL',name:'Sierra Leone',dial:'232',stripZero:true},{iso:'SD',name:'Sudan',dial:'249',stripZero:true},{iso:'TN',name:'Tunisia',dial:'216',stripZero:true},{iso:'ZM',name:'Zambia',dial:'260',stripZero:true},{iso:'ZW',name:'Zimbabwe',dial:'263',stripZero:true},
 {iso:'GB',name:'United Kingdom',dial:'44',stripZero:true},{iso:'US',name:'United States',dial:'1',stripZero:true},{iso:'CA',name:'Canada',dial:'1',stripZero:true},{iso:'IN',name:'India',dial:'91',stripZero:true},{iso:'PK',name:'Pakistan',dial:'92',stripZero:true},{iso:'BD',name:'Bangladesh',dial:'880',stripZero:true},{iso:'CN',name:'China',dial:'86',stripZero:true},{iso:'JP',name:'Japan',dial:'81',stripZero:true},{iso:'AU',name:'Australia',dial:'61',stripZero:true},{iso:'NZ',name:'New Zealand',dial:'64',stripZero:true},{iso:'FR',name:'France',dial:'33',stripZero:true},{iso:'DE',name:'Germany',dial:'49',stripZero:true},{iso:'IT',name:'Italy',dial:'39',stripZero:false},{iso:'ES',name:'Spain',dial:'34',stripZero:true},{iso:'NL',name:'Netherlands',dial:'31',stripZero:true},{iso:'SE',name:'Sweden',dial:'46',stripZero:true},{iso:'NO',name:'Norway',dial:'47',stripZero:true},{iso:'FI',name:'Finland',dial:'358',stripZero:true},{iso:'AE',name:'United Arab Emirates',dial:'971',stripZero:true},{iso:'SA',name:'Saudi Arabia',dial:'966',stripZero:true},{iso:'TR',name:'Türkiye',dial:'90',stripZero:true},{iso:'BR',name:'Brazil',dial:'55',stripZero:true},{iso:'MX',name:'Mexico',dial:'52',stripZero:true},{iso:'SG',name:'Singapore',dial:'65',stripZero:false},{iso:'MY',name:'Malaysia',dial:'60',stripZero:true},{iso:'ID',name:'Indonesia',dial:'62',stripZero:true},{iso:'PH',name:'Philippines',dial:'63',stripZero:true},{iso:'TH',name:'Thailand',dial:'66',stripZero:true},{iso:'IE',name:'Ireland',dial:'353',stripZero:true},{iso:'PL',name:'Poland',dial:'48',stripZero:true},{iso:'PT',name:'Portugal',dial:'351',stripZero:true},{iso:'CH',name:'Switzerland',dial:'41',stripZero:true},{iso:'BE',name:'Belgium',dial:'32',stripZero:true},{iso:'AT',name:'Austria',dial:'43',stripZero:true},{iso:'RU',name:'Russia',dial:'7',stripZero:true},{iso:'UA',name:'Ukraine',dial:'380',stripZero:true},{iso:'AR',name:'Argentina',dial:'54',stripZero:true},{iso:'CL',name:'Chile',dial:'56',stripZero:true},{iso:'CO',name:'Colombia',dial:'57',stripZero:true},{iso:'PE',name:'Peru',dial:'51',stripZero:true},{iso:'VE',name:'Venezuela',dial:'58',stripZero:true},{iso:'KR',name:'South Korea',dial:'82',stripZero:true},{iso:'HK',name:'Hong Kong',dial:'852',stripZero:false},{iso:'TW',name:'Taiwan',dial:'886',stripZero:true},{iso:'IL',name:'Israel',dial:'972',stripZero:true},{iso:'QA',name:'Qatar',dial:'974',stripZero:false},{iso:'KW',name:'Kuwait',dial:'965',stripZero:false},{iso:'BH',name:'Bahrain',dial:'973',stripZero:false},{iso:'OM',name:'Oman',dial:'968',stripZero:false},{iso:'NP',name:'Nepal',dial:'977',stripZero:true},{iso:'LK',name:'Sri Lanka',dial:'94',stripZero:true},{iso:'VN',name:'Vietnam',dial:'84',stripZero:true},{iso:'KH',name:'Cambodia',dial:'855',stripZero:true},{iso:'LA',name:'Laos',dial:'856',stripZero:true},{iso:'MM',name:'Myanmar',dial:'95',stripZero:true},{iso:'AF',name:'Afghanistan',dial:'93',stripZero:true},{iso:'IR',name:'Iran',dial:'98',stripZero:true},{iso:'IQ',name:'Iraq',dial:'964',stripZero:true},{iso:'JO',name:'Jordan',dial:'962',stripZero:true},{iso:'LB',name:'Lebanon',dial:'961',stripZero:true},{iso:'YE',name:'Yemen',dial:'967',stripZero:true},{iso:'GR',name:'Greece',dial:'30',stripZero:true},{iso:'DK',name:'Denmark',dial:'45',stripZero:false},{iso:'IS',name:'Iceland',dial:'354',stripZero:false},{iso:'CZ',name:'Czechia',dial:'420',stripZero:false},{iso:'SK',name:'Slovakia',dial:'421',stripZero:true},{iso:'HU',name:'Hungary',dial:'36',stripZero:true},{iso:'RO',name:'Romania',dial:'40',stripZero:true},{iso:'BG',name:'Bulgaria',dial:'359',stripZero:true},{iso:'HR',name:'Croatia',dial:'385',stripZero:true},{iso:'RS',name:'Serbia',dial:'381',stripZero:true},{iso:'SI',name:'Slovenia',dial:'386',stripZero:true},{iso:'BA',name:'Bosnia and Herzegovina',dial:'387',stripZero:true},{iso:'AL',name:'Albania',dial:'355',stripZero:true},{iso:'MK',name:'North Macedonia',dial:'389',stripZero:true},{iso:'ME',name:'Montenegro',dial:'382',stripZero:true},{iso:'LT',name:'Lithuania',dial:'370',stripZero:true},{iso:'LV',name:'Latvia',dial:'371',stripZero:true},{iso:'EE',name:'Estonia',dial:'372',stripZero:true},{iso:'GE',name:'Georgia',dial:'995',stripZero:true},{iso:'AM',name:'Armenia',dial:'374',stripZero:true},{iso:'AZ',name:'Azerbaijan',dial:'994',stripZero:true},{iso:'KZ',name:'Kazakhstan',dial:'7',stripZero:true},{iso:'UZ',name:'Uzbekistan',dial:'998',stripZero:true},{iso:'KG',name:'Kyrgyzstan',dial:'996',stripZero:true},{iso:'TJ',name:'Tajikistan',dial:'992',stripZero:true},{iso:'MN',name:'Mongolia',dial:'976',stripZero:true},{iso:'FJ',name:'Fiji',dial:'679',stripZero:false},{iso:'PG',name:'Papua New Guinea',dial:'675',stripZero:true},{iso:'WS',name:'Samoa',dial:'685',stripZero:false},{iso:'TO',name:'Tonga',dial:'676',stripZero:false},{iso:'VU',name:'Vanuatu',dial:'678',stripZero:false},{iso:'SB',name:'Solomon Islands',dial:'677',stripZero:false}] as const;
type CountryPhoneFieldProps={id:string;label:string;value:string;onChange:(value:string)=>void;language?:string};
function CountryPhoneField({id,label,value,onChange,language='en'}:CountryPhoneFieldProps){
 const [countryIso,setCountryIso]=useState<string>(()=>{
  const digits=value.replace(/\D/g,'');
  const match=[...PHONE_COUNTRIES].sort((a,b)=>b.dial.length-a.dial.length).find(item=>digits.startsWith(item.dial)&&value.startsWith('+'));
  return match?.iso||'KE';
 });
 const country=PHONE_COUNTRIES.find(item=>item.iso===countryIso)||PHONE_COUNTRIES[0];
 const [nationalNumber,setNationalNumber]=useState(()=>{
  const digits=value.replace(/\D/g,'');
  const match=[...PHONE_COUNTRIES].sort((a,b)=>b.dial.length-a.dial.length).find(item=>digits.startsWith(item.dial)&&value.startsWith('+'));
  return match?digits.slice(match.dial.length):digits;
 });
 const normalize=(raw:string,countryItem:typeof PHONE_COUNTRIES[number])=>{
  let digits=raw.replace(/\D/g,'');
  if(countryItem.stripZero&&digits.startsWith('0'))digits=digits.slice(1);
  onChange(digits?'+'+countryItem.dial+digits:'');
 };
 const updateNumber=(raw:string)=>{
  const cleaned=raw.replace(/[^0-9+\s().-]/g,'');
  if(cleaned.trim().startsWith('+')){
   const digits=cleaned.replace(/\D/g,'');
   const match=[...PHONE_COUNTRIES].sort((a,b)=>b.dial.length-a.dial.length).find(item=>digits.startsWith(item.dial));
   if(match){setCountryIso(match.iso);const national=digits.slice(match.dial.length);setNationalNumber(national);onChange(national?'+'+match.dial+national:'');return;}
  }
  setNationalNumber(cleaned.replace(/\D/g,''));
  normalize(cleaned,country);
 };
 const changeCountry=(iso:string)=>{
  const next=PHONE_COUNTRIES.find(item=>item.iso===iso)||PHONE_COUNTRIES[0];
  setCountryIso(iso);normalize(nationalNumber,next);
  if(next.stripZero&&nationalNumber.startsWith('0'))setNationalNumber(nationalNumber.slice(1));
 };
 const countryLabel=language==='sw'?'Nchi na msimbo wa nchi':language==='fr'?'Pays et indicatif':language==='es'?'País y prefijo':language==='de'?'Land und Vorwahl':language==='nl'?'Land en landcode':language==='fi'?'Maa ja suuntanumero':'Country and calling code';
 const phoneLabel=language==='sw'?'Nambari ya simu':language==='fr'?'Numéro de téléphone':language==='es'?'Número de teléfono':language==='de'?'Telefonnummer':language==='nl'?'Telefoonnummer':language==='fi'?'Puhelinnumero':'Phone number';
 const hint=language==='sw'?'Chagua nchi na uweke nambari yako ya simu. Msimbo wa nchi utaongezwa kiotomatiki.':language==='fr'?'Choisissez le pays et saisissez votre numéro. L’indicatif sera ajouté automatiquement.':language==='es'?'Elige el país e introduce tu número. El prefijo se añadirá automáticamente.':language==='de'?'Wähle das Land und gib deine Telefonnummer ein. Die Vorwahl wird automatisch ergänzt.':language==='nl'?'Kies het land en voer uw telefoonnummer in. De landcode wordt automatisch toegevoegd.':language==='fi'?'Valitse maa ja anna puhelinnumerosi. Suuntanumero lisätään automaattisesti.':'Choose the country and enter your phone number. Its calling code is added automatically.';
 return <div className="country-phone-field">
  <label htmlFor={id+'-country'}>{countryLabel}</label>
  <select id={id+'-country'} value={countryIso} onChange={event=>changeCountry(event.target.value)} aria-label={countryLabel}>
   {PHONE_COUNTRIES.map(item=><option key={item.iso} value={item.iso}>{item.name} (+{item.dial})</option>)}
  </select>
  <label htmlFor={id}>{label}</label>
  <div className="country-phone-number"><span aria-hidden="true">+{country.dial}</span><input id={id} type="tel" inputMode="numeric" autoComplete="tel-national" value={nationalNumber} onChange={event=>updateNumber(event.target.value)} placeholder={phoneLabel} aria-describedby={id+'-hint'}/></div>
  <small id={id+'-hint'}>{hint}</small>
 </div>;
}

function renderAssistantMessageText(content:string){
 const parts=content.split(/(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s<>()]+)/g);
 return parts.map((part,index)=>{
  const markdown=part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
  const rawUrl=markdown?.[2]||(part.startsWith('https://')||part.startsWith('http://')?part:null);
  if(!rawUrl)return part;
  const safeUrl=rawUrl.replace(/[.,!?;:]+$/,'');
  const trailing=rawUrl.slice(safeUrl.length);
  try{
   const parsed=new URL(safeUrl);
   if(parsed.protocol!=='https:'&&parsed.protocol!=='http:')return part;
   const label=markdown?.[1]||parsed.hostname.replace(/^www\./,'');
   return <span key={'assistant-source-link-'+index}><a href={parsed.href} target="_blank" rel="noopener noreferrer">{label}</a>{trailing}</span>;
  }catch{return part;}
 });
}
export default function App(){
 const [isSuperAdmin,setIsSuperAdmin]=useState(false),[adminRole,setAdminRole]=useState<'primary_owner'|'super_admin'|null>(null),[platformConfig,setPlatformConfig]=useState<PlatformConfig|null>(null),[assistantQuotaSummary,setAssistantQuotaSummary]=useState(''),[badFeedbackIndex,setBadFeedbackIndex]=useState<number|null>(null),[badFeedbackReason,setBadFeedbackReason]=useState(''),[badFeedbackSuggestion,setBadFeedbackSuggestion]=useState(''),[feedbackBusy,setFeedbackBusy]=useState(false),[assistantFeedbackInbox,setAssistantFeedbackInbox]=useState<Array<{id:string;reason:string;suggestion:string;created_at:string;read_at:string|null;can_reply:boolean}>>([]),[assistantFeedbackInboxLoading,setAssistantFeedbackInboxLoading]=useState(false),[assistantFeedbackInboxError,setAssistantFeedbackInboxError]=useState(''),[assistantFeedbackActionId,setAssistantFeedbackActionId]=useState<string|null>(null),[assistantFeedbackReplyTo,setAssistantFeedbackReplyTo]=useState<string|null>(null),[assistantFeedbackReplyText,setAssistantFeedbackReplyText]=useState(''),[assistantFeedbackReplyBusy,setAssistantFeedbackReplyBusy]=useState(false),[activeSuspension,setActiveSuspension]=useState<any>(()=>{try{return JSON.parse(localStorage.getItem('vicpro-suspension-notice')||'null');}catch{return null;}}),[suspensionAppealDraft,setSuspensionAppealDraft]=useState(''),[suspensionAppealBusy,setSuspensionAppealBusy]=useState(false),[suspensionCheckComplete,setSuspensionCheckComplete]=useState(false);
 const [session,setSession]=useState<any>(null),[authInitialised,setAuthInitialised]=useState(!supabase),[profile,setProfile]=useState<Profile|null>(null),[mode,setMode]=useState<'login'|'signup'>('login'),[method,setMethod]=useState<'email'|'phone'>('email'),[authMode,setAuthMode]=useState<'password'|'code'>('password'),[identity,setIdentity]=useState(''),[password,setPassword]=useState(''),[confirmPassword,setConfirmPassword]=useState(''),[otp,setOtp]=useState(''),[otpSent,setOtpSent]=useState(false),[displayName,setDisplayName]=useState(''),[error,setError]=useState(''),[authNotice,setAuthNotice]=useState(''),[busy,setBusy]=useState(false),[authRecoveryStep,setAuthRecoveryStep]=useState<'email'|'password'|null>(null),[recoveryLinkSent,setRecoveryLinkSent]=useState(false),[recoveryPassword,setRecoveryPassword]=useState(''),[recoveryConfirmPassword,setRecoveryConfirmPassword]=useState('');
 const [showPassword,setShowPassword]=useState(false),[showConfirmPassword,setShowConfirmPassword]=useState(false),[showRecoveryPassword,setShowRecoveryPassword]=useState(false),[showRecoveryConfirmPassword,setShowRecoveryConfirmPassword]=useState(false);
 const [favoriteChatIds,setFavoriteChatIds]=useState<string[]>(()=>{try{return JSON.parse(localStorage.getItem('vicpro-favorite-chats')||'[]');}catch{return [];}}),[enterToSend,setEnterToSend]=useState(()=>localStorage.getItem('vicpro-enter-to-send')!=='false'),[showMessagePreview,setShowMessagePreview]=useState(()=>localStorage.getItem('vicpro-show-message-preview')!=='false'),[disappearingMessagesEnabled,setDisappearingMessagesEnabled]=useState(()=>localStorage.getItem('vicpro-disappearing-messages')==='true'),[disappearingMessagesHours,setDisappearingMessagesHours]=useState(()=>Number(localStorage.getItem('vicpro-disappearing-hours')||24));
 const [chats,setChats]=useState<Chat[]>([]),[active,setActive]=useState<Chat|null>(null),[messages,setMessages]=useState<Msg[]>([]),[messageReactions,setMessageReactions]=useState<Record<string,MessageReaction[]>>({}),[replyTo,setReplyTo]=useState<Msg|null>(null),[inboxView,setInboxView]=useState<'all'|'unread'|'favorites'|'groups'>('all'),[callHistory,setCallHistory]=useState<any[]>([]),[isRecording,setIsRecording]=useState(false),[isVoicePaused,setIsVoicePaused]=useState(false),[voiceDraft,setVoiceDraft]=useState<{file:File;url:string}|null>(null),[voiceDraftViewOnce,setVoiceDraftViewOnce]=useState(false),[voicePlaybackRate,setVoicePlaybackRate]=useState(1),[reactingTo,setReactingTo]=useState<string|null>(null),[messageMenuFor,setMessageMenuFor]=useState<string|null>(null),[moreReactionsFor,setMoreReactionsFor]=useState<string|null>(null),[reactionSearch,setReactionSearch]=useState(''),[forwardingMessage,setForwardingMessage]=useState<Msg|null>(null),[forwardSearch,setForwardSearch]=useState(''),[contactToSave,setContactToSave]=useState<Profile|null>(null),[contactPhoneDraft,setContactPhoneDraft]=useState(''),[contactInfoTarget,setContactInfoTarget]=useState<Chat|null>(null),[contactInfoData,setContactInfoData]=useState<any|null>(null),[contactInfoLoading,setContactInfoLoading]=useState(false),[contactInfoBlocked,setContactInfoBlocked]=useState(false),[contactInfoBusy,setContactInfoBusy]=useState(false),[contactReportOpen,setContactReportOpen]=useState(false),[contactReportReason,setContactReportReason]=useState(''),[statusViewerTarget,setStatusViewerTarget]=useState<Chat|null>(null),[statusViewerItems,setStatusViewerItems]=useState<any[]>([]),[statusViewerLoading,setStatusViewerLoading]=useState(false),[dismissedContactPrompts,setDismissedContactPrompts]=useState<Record<string,boolean>>(()=>{try{return JSON.parse(localStorage.getItem('vicpro-dismissed-contact-prompts')||'{}');}catch{return {};}}),[groupSelection,setGroupSelection]=useState<string[]>([]),[groupSearch,setGroupSearch]=useState(''),[groupNameDraft,setGroupNameDraft]=useState(''),[showGroupContactPicker,setShowGroupContactPicker]=useState(false),[groupManagerOpen,setGroupManagerOpen]=useState(false),[groupManageMode,setGroupManageMode]=useState<'menu'|'add'|'select-add'|'direct-add'|'remove'|'block'|'report'|'create-report'>('menu'),[groupMembers,setGroupMembers]=useState<any[]>([]),[groupMemberSelection,setGroupMemberSelection]=useState<string[]>([]),[groupContactQuery,setGroupContactQuery]=useState(''),[groupContactResults,setGroupContactResults]=useState<Profile[]>([]),[groupReportReason,setGroupReportReason]=useState(''),[groupReportTarget,setGroupReportTarget]=useState<string|null>(null),[groupRenameTarget,setGroupRenameTarget]=useState<Chat|null>(null),[groupRenameDraft,setGroupRenameDraft]=useState(''),[groupSettingsTarget,setGroupSettingsTarget]=useState<Chat|null>(null),[groupPostMode,setGroupPostMode]=useState(false),[notificationMutes,setNotificationMutes]=useState<Record<string,boolean>>({}),[groupPostSoundEnabled,setGroupPostSoundEnabled]=useState(()=>localStorage.getItem('vicpro-group-post-sound')!=='off'),[draft,setDraft]=useState(''),[query,setQuery]=useState(''),[activeSuggestionIndex,setActiveSuggestionIndex]=useState(-1),[contacts,setContacts]=useState<Profile[]>([]),[savedContacts,setSavedContacts]=useState<Profile[]>([]),[addressBookContacts,setAddressBookContacts]=useState<AddressBookEntry[]>([]),[newContactName,setNewContactName]=useState(''),[newContactEmail,setNewContactEmail]=useState(''),[newContactPhone,setNewContactPhone]=useState(''),[tab,setTab]=useState('home'),[call,setCall]=useState<'voice'|'video'|null>(null),[callState,setCallState]=useState(''),[incoming,setIncoming]=useState<any>(null),[announcement,setAnnouncement]=useState(''),[spokenFeedback,setSpokenFeedback]=useState(()=>localStorage.getItem('vicpro-spoken-feedback')!=='false'),[notificationsMuted,setNotificationsMuted]=useState(()=>localStorage.getItem('vicpro-notifications-muted')==='true'),[profileNameDraft,setProfileNameDraft]=useState(''),[attachmentFile,setAttachmentFile]=useState<File|null>(null),[sending,setSending]=useState(false),[uploadProgress,setUploadProgress]=useState(0),[callSignalReady,setCallSignalReady]=useState(false),[speakerBlocked,setSpeakerBlocked]=useState(false),[speakerMuted,setSpeakerMuted]=useState(false),[showAttachMenu,setShowAttachMenu]=useState(false),[showEmojiPicker,setShowEmojiPicker]=useState(false),[emojiSearch,setEmojiSearch]=useState(''),[showShareContact,setShowShareContact]=useState(false),[shareContactName,setShareContactName]=useState(''),[shareContactDetails,setShareContactDetails]=useState(''),[showShortcuts,setShowShortcuts]=useState(false),[showAddParticipants,setShowAddParticipants]=useState(false),[callSound,setCallSound]=useState(()=>getInitialCallSound()),[outgoingSound,setOutgoingSound]=useState(()=>localStorage.getItem('vicpro-outgoing-sound')||'ringback'),[sentSound,setSentSound]=useState(()=>localStorage.getItem('vicpro-sent-sound')||'sent'),[receivedSound,setReceivedSound]=useState(()=>localStorage.getItem('vicpro-received-sound')||'received'),[customCallName,setCustomCallName]=useState(''),[customOutgoingName,setCustomOutgoingName]=useState(''),[customSentName,setCustomSentName]=useState(''),[customReceivedName,setCustomReceivedName]=useState(''),[customGroupName,setCustomGroupName]=useState(''),[groupSound,setGroupSound]=useState(()=>localStorage.getItem('vicpro-group-sound')||'bell'),[notificationsEnabled,setNotificationsEnabled]=useState(()=>localStorage.getItem('vicpro-notifications-enabled')==='true'),[screenSharing,setScreenSharing]=useState(false),[peerOnline,setPeerOnline]=useState<boolean|null>(null),[installPrompt,setInstallPrompt]=useState<any>(null),[previewingSound,setPreviewingSound]=useState<LocalSoundKind|null>(null),[assistantMessages,setAssistantMessages]=useState<AssistantMessage[]>([]),[assistantChats,setAssistantChats]=useState<AssistantChatSummary[]>([]),[activeAssistantChatId,setActiveAssistantChatId]=useState<string|null>(null),[assistantFeedback,setAssistantFeedback]=useState<Record<string,'good'|'bad'>>({}),[assistantLoadedFor,setAssistantLoadedFor]=useState<string|null>(null),[assistantDraft,setAssistantDraft]=useState(''),[assistantAttachmentFile,setAssistantAttachmentFile]=useState<File|null>(null),[assistantBusy,setAssistantBusy]=useState(false),[assistantListening,setAssistantListening]=useState(false),[assistantVoiceModeActive,setAssistantVoiceModeActive]=useState(false),[assistantSpeechStatus,setAssistantSpeechStatus]=useState<'idle'|'speaking'|'paused'>('idle'),[assistantReadingKey,setAssistantReadingKey]=useState<string|null>(null),[assistantEmojiPicker,setAssistantEmojiPicker]=useState(false),[selectedSystemVoice,setSelectedSystemVoice]=useState(()=>localStorage.getItem('vicpro-system-voice')||''),[selectedAssistantVoices,setSelectedAssistantVoices]=useState<Record<string,string>>({}),[assistantVoiceLanguageFilter,setAssistantVoiceLanguageFilter]=useState('en'),[assistantVoiceStatus,setAssistantVoiceStatus]=useState(''),[onlineAssistantVoices,setOnlineAssistantVoices]=useState<any[]>([]),[onlineAssistantVoiceStatus,setOnlineAssistantVoiceStatus]=useState(''),[assistantCloudDictationEnabled,setAssistantCloudDictationEnabled]=useState(false),[assistantTranscribing,setAssistantTranscribing]=useState(false),[assistantScreenSharing,setAssistantScreenSharing]=useState(false),[describerCameraActive,setDescriberCameraActive]=useState(false),[assistantLiveVisionActive,setAssistantLiveVisionActive]=useState(false),[assistantLiveVisionStatus,setAssistantLiveVisionStatus]=useState('Live Vision Conversation is off.'),[describerBusy,setDescriberBusy]=useState(false),[describerPrompt,setDescriberPrompt]=useState('Describe what is visible in the camera view.'),[describerReply,setDescriberReply]=useState(''),[describerStatus,setDescriberStatus]=useState('Start the camera when you are ready. VicPro only sends a still image when you press Describe.'),[assistantAutoRead,setAssistantAutoRead]=useState(true),[assistantAutoWebSearch,setAssistantAutoWebSearch]=useState(true),[assistantAutoSendDictation,setAssistantAutoSendDictation]=useState(false),[assistantPreferencesLoadedFor,setAssistantPreferencesLoadedFor]=useState<string|null>(null),[assistantForceWebSearch,setAssistantForceWebSearch]=useState(false),[availableAssistantVoices,setAvailableAssistantVoices]=useState<SpeechSynthesisVoice[]>([]),[languageSaving,setLanguageSaving]=useState(false),[languageSaveStatus,setLanguageSaveStatus]=useState(''),[language,setLanguage]=useState(()=>localStorage.getItem('vicpro-language')||'en'),[largeText,setLargeText]=useState(()=>localStorage.getItem('vicpro-large-text')==='true'),[highContrast,setHighContrast]=useState(()=>localStorage.getItem('vicpro-high-contrast')==='true'),[comfortableSpacing,setComfortableSpacing]=useState(()=>localStorage.getItem('vicpro-comfortable-spacing')==='true'),[theme,setTheme]=useState<'system'|'light'|'dark'>(()=>{const saved=localStorage.getItem('vicpro-theme');return saved==='light'||saved==='dark'?saved:'system';}),[deleteConfirmation,setDeleteConfirmation]=useState(''),[deletingAccount,setDeletingAccount]=useState(false),[clearingMyChats,setClearingMyChats]=useState(false);
 const [callNetworkLabel,setCallNetworkLabel]=useState('');
 const notificationsMutedRef=useRef(notificationsMuted);
 // Invalidates delayed microphone permission and ICE setup when a call is ended or the signed-in account changes.
 const callGenerationRef=useRef(0),previousCallSessionUserRef=useRef<string|null>(null);
 const panelReturnRef=useRef<Array<{tab:string;active:Chat|null;inboxView:'all'|'unread'|'favorites'|'groups'}>>([]);
 useEffect(()=>{if(session?.user?.id){setTab('chats');setActive(null);setInboxView('all');setQuery('');}},[session?.user?.id]);
 useEffect(()=>{
  let cancelled=false;
  if(!session?.user?.id||!supabase){setIsSuperAdmin(false);setAdminRole(null);setPlatformConfig(null);return;}
  void Promise.all([
   supabase.functions.invoke('vicpro-admin',{body:{action:'bootstrap'}}),
   supabase.functions.invoke('vicpro-admin',{body:{action:'public-config'}})
  ]).then(([adminResult,configResult])=>{
   if(cancelled)return;
   const owner= !adminResult.error&&adminResult.data?.isSuperAdmin===true;
   setIsSuperAdmin(owner);
   if(!configResult.error&&configResult.data){
    setAdminRole(configResult.data.adminRole||adminResult.data?.adminRole||null);
    setPlatformConfig(configResult.data);
   }else setAdminRole(adminResult.data?.adminRole||null);
  }).catch(()=>{if(!cancelled){setIsSuperAdmin(false);setAdminRole(null);setPlatformConfig(null);}});
  return()=>{cancelled=true;};
 },[session?.user?.id]);
 useEffect(()=>{if(tab==='assistant-settings'&&session?.user?.id)void refreshAssistantVoices();},[tab,session?.user?.id]);
 useEffect(()=>{
  if(!supabase){setSuspensionCheckComplete(true);return;}
  if(!session?.user?.id){setSuspensionCheckComplete(true);return;}
  let cancelled=false,busy=false;setSuspensionCheckComplete(false);
  const checkSuspension=async()=>{
   if(busy||cancelled)return;busy=true;
   try{
    const {data,error}=await supabase.functions.invoke('vicpro-moderation',{body:{action:'status'}});
    if(cancelled)return;
    if(error){setAnnouncement('VicPro could not refresh your account-safety status. Message sending will remain protected.');setSuspensionCheckComplete(true);return;}
    if(data?.suspended===true){
     const notice={...data.suspension,appealToken:data.appealToken||null,appealStatus:data.appealStatus||'not_submitted',appealMessage:''};
     localStorage.setItem('vicpro-suspension-notice',JSON.stringify(notice));setActiveSuspension(notice);setSuspensionCheckComplete(true);
     setAnnouncement(notice.is_permanent?'Your VicPro account is restricted. Read the notice and use the appeal form.':'Your VicPro account is suspended until '+new Date(notice.expires_at).toLocaleString('en-KE',{timeZone:'Africa/Nairobi'})+'. Read the notice and use the appeal form.');
     await supabase.auth.signOut({scope:'local'});setSession(null);setProfile(null);setActive(null);setChats([]);setMessages([]);
    }else{localStorage.removeItem('vicpro-suspension-notice');setActiveSuspension(null);setSuspensionCheckComplete(true);}
   }catch{if(!cancelled){setSuspensionCheckComplete(true);setAnnouncement('VicPro could not refresh your account-safety status. Message sending will remain protected.');}}
   finally{busy=false;}
  };
  void checkSuspension();const timer=window.setInterval(()=>void checkSuspension(),30000);
  return()=>{cancelled=true;window.clearInterval(timer);};
 },[session?.user?.id]);
 useEffect(()=>{notificationsMutedRef.current=notificationsMuted;},[notificationsMuted]);
 useEffect(()=>{const root=document.documentElement;const apply=()=>{const resolved=theme==='system'?(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):theme;root.dataset.theme=resolved;};apply();const media=window.matchMedia('(prefers-color-scheme: dark)');media.addEventListener?.('change',apply);return()=>media.removeEventListener?.('change',apply);},[theme]);
 useEffect(()=>{void readLocalSound('group').then(saved=>{if(saved)setCustomGroupName(saved.fileName);});},[]);
 useEffect(()=>{if(localStorage.getItem('vicpro-message-sound-version')==='2')return;const oldSent=localStorage.getItem('vicpro-sent-sound');const oldReceived=localStorage.getItem('vicpro-received-sound');if(!oldSent||oldSent==='sent'){setSentSound('soft');localStorage.setItem('vicpro-sent-sound','soft');}if(!oldReceived||oldReceived==='received'){setReceivedSound('bell');localStorage.setItem('vicpro-received-sound','bell');}localStorage.setItem('vicpro-message-sound-version','2');},[]);
 const conversationRegionRef=useRef<HTMLElement|null>(null),messageContextMenuRef=useRef<HTMLDivElement|null>(null),messageMenuButtonRefs=useRef<Record<string,HTMLButtonElement|null>>({}),addressBookSyncInFlightRef=useRef<Promise<void>|null>(null),accountMenuSummaryRef=useRef<HTMLElement|null>(null),pc=useRef<RTCPeerConnection|null>(null),localStream=useRef<MediaStream|null>(null),remoteAudio=useRef<HTMLAudioElement>(null),remoteVideo=useRef<HTMLVideoElement>(null),localVideo=useRef<HTMLVideoElement>(null),voicePreviewRef=useRef<HTMLAudioElement>(null),voiceMessageAudioRefs=useRef<Record<string,HTMLAudioElement|null>>({}),channel=useRef<any>(null),callPeer=useRef<{id:string;conversationId:string;callId:string}|null>(null),pendingCandidates=useRef<RTCIceCandidateInit[]>([]),preCallCandidates=useRef<Record<string,RTCIceCandidateInit[]>>({}),answerCallButton=useRef<HTMLButtonElement>(null),endCallButton=useRef<HTMLButtonElement>(null),dialogReturnFocus=useRef<HTMLElement|null>(null),messageInputRef=useRef<HTMLInputElement>(null),attachButtonRef=useRef<HTMLButtonElement>(null),emojiButtonRef=useRef<HTMLButtonElement>(null),fileInputRef=useRef<HTMLInputElement>(null),ringtoneAudioRef=useRef<AudioContext|null>(null),customRingtoneAudioRef=useRef<HTMLAudioElement|null>(null),ringtoneGenerationRef=useRef(0),ringtoneIntervalRef=useRef<number|null>(null),previewAudioRef=useRef<HTMLAudioElement|null>(null),previewContextRef=useRef<AudioContext|null>(null),previewTimeoutRef=useRef<number|null>(null),previewObjectUrlRef=useRef<string|null>(null),screenSenderRef=useRef<RTCRtpSender|null>(null),screenStreamRef=useRef<MediaStream|null>(null),callTimeoutRef=useRef<number|null>(null),callShortcutTimerRef=useRef<number|null>(null),speechVoicesRef=useRef<SpeechSynthesisVoice[]>([]),outgoingToneContextRef=useRef<AudioContext|null>(null),outgoingToneAudioRef=useRef<HTMLAudioElement|null>(null),outgoingToneIntervalRef=useRef<number|null>(null),outgoingToneGenerationRef=useRef(0),assistantInputRef=useRef<HTMLTextAreaElement>(null),assistantFileInputRef=useRef<HTMLInputElement>(null),assistantMenuButtonRefs=useRef<Array<HTMLButtonElement|null>>([]),googleImportRunningRef=useRef(false),voiceRecorderRef=useRef<MediaRecorder|null>(null),voiceRecorderStreamRef=useRef<MediaStream|null>(null),voiceChunksRef=useRef<Blob[]>([]),voiceCancelledRef=useRef(false),assistantRecognitionRef=useRef<any>(null),assistantDictationTextRef=useRef(''),assistantDictationBaseRef=useRef(''),assistantDictationFailedRef=useRef(false),assistantDictationCancelledRef=useRef(false),assistantDictationStopRequestedRef=useRef(false),assistantVoiceModeRef=useRef(false),assistantVoiceSilenceTimerRef=useRef<number|null>(null),assistantVoiceLastSpeechAtRef=useRef(0),assistantVoiceLastReplyRef=useRef(''),assistantChatsRef=useRef<AssistantChatSummary[]>([]),assistantUtteranceRef=useRef<SpeechSynthesisUtterance|null>(null),assistantReadingKeyRef=useRef<string|null>(null),assistantVoiceRefreshGenerationRef=useRef(0),assistantOnlineAudioRef=useRef<AssistantOnlineAudioPlayback|null>(null),assistantOnlineAudioContextRef=useRef<AudioContext|null>(null),assistantDictationRecorderRef=useRef<MediaRecorder|null>(null),assistantDictationStreamRef=useRef<MediaStream|null>(null),assistantDictationChunksRef=useRef<Blob[]>([]),assistantScreenStreamRef=useRef<MediaStream|null>(null),assistantScreenVideoRef=useRef<HTMLVideoElement|null>(null),describerCameraStreamRef=useRef<MediaStream|null>(null),describerCameraVideoRef=useRef<HTMLVideoElement|null>(null),assistantLiveVisionTimerRef=useRef<number|null>(null),assistantLiveVisionActiveRef=useRef(false),assistantRequestInFlightRef=useRef(false),assistantQueuedMessageRef=useRef<{content:string;forceReadAloud:boolean}|null>(null),assistantLiveVisionLastDescriptionRef=useRef(''),assistantLiveVisionLastFrameSignatureRef=useRef<number[]|null>(null),assistantLiveVisionLastSentAtRef=useRef(0);
 const configured=!!supabase;
 const onlineAssistantLanguages=Array.from(new Set(onlineAssistantVoices.map((voice:any)=>String(voice.locale||'').toLowerCase().split('-')[0]).filter(Boolean)));
 const assistantVoiceLanguageOptions=Array.from(new Set(['en','sw','fr','es','de','nl','fi',...availableAssistantVoices.map(voice=>voice.lang.toLowerCase().split('-')[0]),...onlineAssistantLanguages])).filter(Boolean).sort((a,b)=>a.localeCompare(b));
 const filteredOnlineAssistantVoices=onlineAssistantVoices.filter((voice:any)=>String(voice.locale||'').toLowerCase().split('-')[0]===assistantVoiceLanguageFilter).sort((a:any,b:any)=>String(a.name||a.shortName).localeCompare(String(b.name||b.shortName)));
 const filteredAssistantVoices=availableAssistantVoices.filter(voice=>voice.lang.toLowerCase().split('-')[0]===assistantVoiceLanguageFilter).sort((a,b)=>a.name.localeCompare(b.name));
 const selectedAssistantVoice=selectedAssistantVoices[assistantVoiceLanguageFilter]||'';
  const t=(key:string)=>AUTH_COPY[language]?.[key]||AUTH_EXTRA_COPY[language]?.[key]||AUTH_UI_COPY[language]?.[key]||AUTH_COPY.en[key]||AUTH_EXTRA_COPY.en[key]||AUTH_UI_COPY.en[key]||key;
 const languageText=(key:string)=>LANGUAGE_MENU_COPY[language]?.[key]||LANGUAGE_MENU_COPY.en[key]||key;
 async function changeLanguage(next:string){
  if(!SUPPORTED_LANGUAGE_CODES.includes(next as any))return;
  setLanguage(next);localStorage.setItem('vicpro-language',next);
  const copy=LANGUAGE_MENU_COPY[next]||LANGUAGE_MENU_COPY.en;
  setLanguageSaveStatus(copy.saving);setAnnouncement(copy.saving);
  if(!supabase||!session?.user?.id){setLanguageSaveStatus(copy.saved);setAnnouncement(copy.saved);return;}
  setLanguageSaving(true);
  const {error:saveError}=await supabase.from('profiles').update({preferred_language:next}).eq('id',session.user.id);
  setLanguageSaving(false);
  if(saveError){setLanguageSaveStatus(copy.saveFailed);setAnnouncement(copy.saveFailed);return;}
  setProfile(old=>old?{...old,preferred_language:next}:old);
  setLanguageSaveStatus(copy.saved);setAnnouncement(copy.saved);
 }
 function closeLanguageMenu(){closePanel();}
 const assistantSpeechLanguage=ASSISTANT_SPEECH_LANGUAGE;
 useEffect(()=>()=>{if(voiceDraft?.url)URL.revokeObjectURL(voiceDraft.url);},[voiceDraft?.url]);
 useEffect(()=>{const onInstallPrompt=(event:Event)=>{event.preventDefault();setInstallPrompt(event as any);};window.addEventListener('beforeinstallprompt',onInstallPrompt);return()=>window.removeEventListener('beforeinstallprompt',onInstallPrompt);},[]);
 useEffect(()=>{
 const userId=session?.user?.id as string|undefined;
 setAssistantPreferencesLoadedFor(null);
 if(!userId){
  setSelectedAssistantVoices({});setAssistantVoiceLanguageFilter('en');setAssistantAutoRead(true);setAssistantAutoWebSearch(false);setAssistantCloudDictationEnabled(false);
  return;
 }
 const storageKey='vicpro-assistant-preferences:'+userId;
 let preferences:any=null;
 try{const raw=localStorage.getItem(storageKey);if(raw)preferences=JSON.parse(raw);}catch{}
 if(!preferences){
  try{
   const legacyVoices=JSON.parse(localStorage.getItem('vicpro-assistant-voices-by-language')||'{}');
   const cleanVoices=Object.fromEntries(Object.entries(legacyVoices||{}).filter(([,value])=>typeof value==='string'));
   preferences={voices:cleanVoices,voiceLanguage:localStorage.getItem('vicpro-assistant-voice-language')||'en',autoRead:localStorage.getItem('vicpro-assistant-auto-read')!=='false',webAccess:localStorage.getItem('vicpro-assistant-web-access')==='true',cloudDictation:false};
   if(Object.keys(cleanVoices).length||localStorage.getItem('vicpro-assistant-voice-language')!==null||localStorage.getItem('vicpro-assistant-auto-read')!==null||localStorage.getItem('vicpro-assistant-web-access')!==null)localStorage.setItem(storageKey,JSON.stringify(preferences));
  }catch{}
 }
 for(const legacyKey of ['vicpro-assistant-voices-by-language','vicpro-assistant-voice-language','vicpro-assistant-auto-read','vicpro-assistant-web-access'])localStorage.removeItem(legacyKey);
 const webSearchDefaultKey='vicpro-auto-web-search-default-v1:'+userId;if(localStorage.getItem(webSearchDefaultKey)!=='true'){preferences={...(preferences||{}),webAccess:true};try{localStorage.setItem(storageKey,JSON.stringify(preferences));localStorage.setItem(webSearchDefaultKey,'true');}catch{}}const storedVoices=preferences?.voices&&typeof preferences.voices==='object'&&!Array.isArray(preferences.voices)?preferences.voices:{};
 const voices:Record<string,string>=Object.fromEntries(Object.entries(storedVoices).filter(([,value])=>typeof value==='string'&&!value.startsWith('piper:'))) as Record<string,string>;
 setSelectedAssistantVoices(voices);
 setAssistantVoiceLanguageFilter(typeof preferences?.voiceLanguage==='string'?preferences.voiceLanguage:'en');
 setAssistantAutoRead(preferences?.autoRead!==false);setAssistantAutoWebSearch(preferences?.webAccess!==false);setAssistantAutoSendDictation(preferences?.autoSendDictation===true);setAssistantCloudDictationEnabled(preferences?.cloudDictation===true);
 setAssistantPreferencesLoadedFor(userId);
},[session?.user?.id]);
useEffect(()=>{
 const userId=session?.user?.id as string|undefined;
 if(!userId||assistantPreferencesLoadedFor!==userId)return;
 try{localStorage.setItem('vicpro-assistant-preferences:'+userId,JSON.stringify({voices:selectedAssistantVoices,voiceLanguage:assistantVoiceLanguageFilter,autoRead:assistantAutoRead,webAccess:assistantAutoWebSearch,autoSendDictation:assistantAutoSendDictation}));}catch{}
},[session?.user?.id,assistantPreferencesLoadedFor,selectedAssistantVoices,assistantVoiceLanguageFilter,assistantAutoRead,assistantAutoWebSearch,assistantAutoSendDictation]);
useEffect(()=>{if(tab!=='assistant-settings')return;void refreshAssistantVoices();},[tab]);
 useEffect(()=>{
  const stream=assistantScreenStreamRef.current;const video=assistantScreenVideoRef.current;
  if(assistantScreenSharing&&stream&&video){video.srcObject=stream;void video.play().catch(()=>setAnnouncement('Screen sharing is on, but the preview could not play. You can still stop screen sharing at any time.'));}
 },[assistantScreenSharing]);
 useEffect(()=>{
  const stream=describerCameraStreamRef.current;const video=describerCameraVideoRef.current;
  if(describerCameraActive&&stream&&video){video.srcObject=stream;void video.play().catch(()=>setDescriberStatus('Camera is active, but its preview could not play. Try stopping and starting the camera again.'));}
 },[describerCameraActive]);
 useEffect(()=>{if(tab!=='assistant'&&describerCameraStreamRef.current)stopDescriberCamera(false);},[tab]);
 useEffect(()=>{
  const unlockAssistantAudio=()=>{
   try{
    const AudioContextCtor=window.AudioContext||(window as any).webkitAudioContext;
    if(!AudioContextCtor)return;
    if(!assistantOnlineAudioContextRef.current)assistantOnlineAudioContextRef.current=new AudioContextCtor();
    const context=assistantOnlineAudioContextRef.current;
    if(context.state==='suspended')void context.resume().catch(()=>{});
   }catch{}
  };
  window.addEventListener('pointerdown',unlockAssistantAudio,true);
  window.addEventListener('keydown',unlockAssistantAudio,true);
  window.addEventListener('click',unlockAssistantAudio,true);
  return()=>{
   window.removeEventListener('pointerdown',unlockAssistantAudio,true);
   window.removeEventListener('keydown',unlockAssistantAudio,true);
   window.removeEventListener('click',unlockAssistantAudio,true);
   stopAssistantScreenShare(false);stopDescriberCamera(false);clearAssistantOnlineAudio();
   const context=assistantOnlineAudioContextRef.current;assistantOnlineAudioContextRef.current=null;
   if(context)void context.close().catch(()=>{});
  };
 },[]);
 useEffect(()=>{
  if(!('speechSynthesis' in window))return;
  const synthesis=window.speechSynthesis;
  const update=()=>{
   const voices=synthesis.getVoices();
   if(voices.length){setAvailableAssistantVoices(voices);speechVoicesRef.current=voices;}
  };
  update();
  synthesis.addEventListener('voiceschanged',update);
  const retryTimers=[250,750,1500,3000].map(delay=>window.setTimeout(update,delay));
  return()=>{
   retryTimers.forEach(timer=>window.clearTimeout(timer));
   synthesis.removeEventListener('voiceschanged',update);
  };
 },[]);
 useEffect(()=>{if(!session||!supabase)return;let cancelled=false;void supabase.from('conversation_notification_settings').select('conversation_id,muted').eq('user_id',session.user.id).then(({data,error})=>{if(cancelled||error)return;const next:Record<string,boolean>={};for(const row of data||[])next[row.conversation_id]=!!row.muted;setNotificationMutes(next);});return()=>{cancelled=true;};},[session?.user?.id]);
 useEffect(()=>{void(async()=>{try{const [a,b,c,d]=await Promise.all([readLocalSound('call'),readLocalSound('outgoing'),readLocalSound('sent'),readLocalSound('received')]);if(a)setCustomCallName(a.fileName);if(b)setCustomOutgoingName(b.fileName);if(c)setCustomSentName(c.fileName);if(d)setCustomReceivedName(d.fileName);}catch{}})();},[]);
 useEffect(()=>{document.documentElement.lang=language;localStorage.setItem('vicpro-language',language);},[language]);
 useEffect(()=>{const root=document.documentElement;root.classList.toggle('vicpro-large-text',largeText);root.classList.toggle('vicpro-high-contrast',highContrast);root.classList.toggle('vicpro-comfortable-spacing',comfortableSpacing);localStorage.setItem('vicpro-large-text',String(largeText));localStorage.setItem('vicpro-high-contrast',String(highContrast));localStorage.setItem('vicpro-comfortable-spacing',String(comfortableSpacing));},[largeText,highContrast,comfortableSpacing]);
 useEffect(()=>()=>{assistantDictationCancelledRef.current=true;assistantRecognitionRef.current?.stop?.();stopOutgoingRingback();},[]);
 useEffect(()=>{
  const userId=session?.user?.id as string|undefined;
  setAssistantLoadedFor(null);
  if(!userId){
   assistantChatsRef.current=[];
   setAssistantChats([]);setActiveAssistantChatId(null);setAssistantMessages([]);setAssistantFeedback({});
   return;
  }
  try{
   const listKey='vicpro-assistant-chats:'+userId;
   let chats=JSON.parse(localStorage.getItem(listKey)||'[]');
   if(!Array.isArray(chats)||!chats.length){
    let legacy:AssistantMessage[]=[];
    try{
     const old=JSON.parse(localStorage.getItem('vicpro-assistant-messages:'+userId)||'[]');
     legacy=Array.isArray(old)?old.filter((item:any)=>item&&['user','assistant'].includes(item.role)&&typeof item.content==='string').slice(-40):[];
    }catch{}
    const id=crypto.randomUUID();
    const firstUser=legacy.find(item=>item.role==='user')?.content||'';
    chats=[{id,title:firstUser.trim().replace(/\s+/g,' ').slice(0,48)||'New AI chat',updatedAt:new Date().toISOString(),messageCount:legacy.length}];
    localStorage.setItem('vicpro-assistant-thread:'+userId+':'+id,JSON.stringify(legacy));
    localStorage.setItem(listKey,JSON.stringify(chats));
    localStorage.removeItem('vicpro-assistant-messages:'+userId);
   }
   const safeChats:AssistantChatSummary[]=chats.filter((item:any)=>item&&typeof item.id==='string'&&typeof item.title==='string').map((item:any)=>({id:item.id,title:item.title,updatedAt:item.updatedAt||new Date().toISOString(),messageCount:Number(item.messageCount)||0}));
   const selected=safeChats[0]||{id:crypto.randomUUID(),title:'New AI chat',updatedAt:new Date().toISOString(),messageCount:0};
   if(!safeChats.length){safeChats.push(selected);localStorage.setItem(listKey,JSON.stringify(safeChats));localStorage.setItem('vicpro-assistant-thread:'+userId+':'+selected.id,'[]');}
   assistantChatsRef.current=safeChats;
   setAssistantChats(safeChats);setActiveAssistantChatId(selected.id);
   const saved=JSON.parse(localStorage.getItem('vicpro-assistant-thread:'+userId+':'+selected.id)||'[]');
   setAssistantMessages(Array.isArray(saved)?saved.filter((item:any)=>item&&['user','assistant'].includes(item.role)&&typeof item.content==='string').slice(-40):[]);
   const feedback=JSON.parse(localStorage.getItem('vicpro-assistant-feedback:'+userId+':'+selected.id)||'{}');
   setAssistantFeedback(feedback&&typeof feedback==='object'?feedback:{});
  }catch{
   const id=crypto.randomUUID(),created={id,title:'New AI chat',updatedAt:new Date().toISOString(),messageCount:0};
   assistantChatsRef.current=[created];setAssistantChats([created]);setActiveAssistantChatId(id);setAssistantMessages([]);setAssistantFeedback({});
   try{localStorage.setItem('vicpro-assistant-chats:'+userId,JSON.stringify([created]));localStorage.setItem('vicpro-assistant-thread:'+userId+':'+id,'[]');}catch{}
  }
  setAssistantLoadedFor(userId);
 },[session?.user?.id]);
 useEffect(()=>{
  const userId=session?.user?.id as string|undefined;
  if(!userId||assistantLoadedFor!==userId||!activeAssistantChatId)return;
  const savedMessages=assistantMessages.slice(-40);
  try{
   localStorage.setItem('vicpro-assistant-thread:'+userId+':'+activeAssistantChatId,JSON.stringify(savedMessages));
   const firstUser=savedMessages.find(item=>item.role==='user')?.content||'';
   const title=firstUser.trim().replace(/\s+/g,' ').slice(0,48)||'New AI chat';
   const summary:AssistantChatSummary={id:activeAssistantChatId,title,updatedAt:new Date().toISOString(),messageCount:savedMessages.length};
   const next=[summary,...assistantChatsRef.current.filter(item=>item.id!==activeAssistantChatId)];
   assistantChatsRef.current=next;setAssistantChats(next);
   localStorage.setItem('vicpro-assistant-chats:'+userId,JSON.stringify(next));
  }catch{}
 },[assistantMessages,session?.user?.id,assistantLoadedFor,activeAssistantChatId]);
 useEffect(()=>()=>{stopSoundPreview(false);stopAssistantReadAloud(false);},[]);
 useEffect(()=>{if(tab!=='notifications'&&previewingSound)stopSoundPreview(false);},[tab,previewingSound]);
 useEffect(()=>{
  if(!messageMenuFor)return;
  const timer=window.setTimeout(()=>messageContextMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')?.focus(),0);
  return()=>window.clearTimeout(timer);
 },[messageMenuFor]);
 useEffect(()=>{
  if(!messageMenuFor)return;
  const closeFromOutside=(event:PointerEvent)=>{
   const target=event.target;
   if(target instanceof Element&&!target.closest('.message-context-area')){setMessageMenuFor(null);setReactingTo(null);}
  };
  document.addEventListener('pointerdown',closeFromOutside);
  return()=>document.removeEventListener('pointerdown',closeFromOutside);
 },[messageMenuFor]);
 useEffect(()=>{if(!moreReactionsFor)return;const timer=window.setTimeout(()=>document.getElementById('message-emoji-search-'+moreReactionsFor)?.focus(),0);return()=>window.clearTimeout(timer);},[moreReactionsFor]);
 useEffect(()=>{setMessageMenuFor(null);setReactingTo(null);setMoreReactionsFor(null);if(!active?.id||tab!=='chats')return;const timer=window.setTimeout(()=>conversationRegionRef.current?.focus(),80);return()=>window.clearTimeout(timer);},[active?.id,tab]);
 useEffect(()=>{let cancelled=false;void Promise.all([readLocalSound('call'),readLocalSound('sent'),readLocalSound('received')]).then(([callEntry,sentEntry,receivedEntry])=>{if(cancelled)return;if(callEntry)setCustomCallName(callEntry.fileName);else if(callSound==='custom'){setCallSound('sunrise');localStorage.setItem('vicpro-call-sound','sunrise');}if(sentEntry)setCustomSentName(sentEntry.fileName);else if(sentSound==='custom'){setSentSound('sent');localStorage.setItem('vicpro-sent-sound','sent');}if(receivedEntry)setCustomReceivedName(receivedEntry.fileName);else if(receivedSound==='custom'){setReceivedSound('received');localStorage.setItem('vicpro-received-sound','received');}}).catch(()=>{});return()=>{cancelled=true;};},[]);
 useEffect(()=>{const dialogOpen=!!incoming||!!call;if(dialogOpen){if(!dialogReturnFocus.current)dialogReturnFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null;(incoming?answerCallButton.current:endCallButton.current)?.focus();}else if(dialogReturnFocus.current){dialogReturnFocus.current.focus();dialogReturnFocus.current=null;}},[incoming,call]);
 useEffect(()=>{if(!incoming&&!call)return;const onKeyDown=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();if(incoming){declineCall();}else endCall();return;}if(event.key!=='Tab')return;const dialog=document.querySelector<HTMLElement>('[role="alertdialog"],[role="dialog"]');if(!dialog)return;const items=Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]),[tabindex]:not([tabindex="-1"])')).filter(el=>el.offsetParent!==null);if(!items.length){event.preventDefault();dialog.focus();return;}const first=items[0],last=items[items.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}};window.addEventListener('keydown',onKeyDown);return()=>window.removeEventListener('keydown',onKeyDown);},[incoming,call]);
 useEffect(()=>{if(!supabase||!window.vicpro?.onAuthCallback)return;const unsubscribe=window.vicpro.onAuthCallback(async(rawUrl:string)=>{try{const callbackUrl=new URL(rawUrl);if(callbackUrl.protocol!=='vicpro:'||callbackUrl.hostname!=='auth'||callbackUrl.pathname!=='/callback')return;const hash=new URLSearchParams(callbackUrl.hash.replace(/^#/,''));const errorDescription=hash.get('error_description')||callbackUrl.searchParams.get('error_description');if(errorDescription)throw new Error(errorDescription);const code=callbackUrl.searchParams.get('code');if(code){const {error}=await supabase.auth.exchangeCodeForSession(code);if(error)throw error;}else{const accessToken=hash.get('access_token');const refreshToken=hash.get('refresh_token');if(accessToken&&refreshToken){const {error}=await supabase.auth.setSession({access_token:accessToken,refresh_token:refreshToken});if(error)throw error;}else{const tokenHash=callbackUrl.searchParams.get('token_hash');const type=callbackUrl.searchParams.get('type');if(!tokenHash||!type)throw new Error('The verification link did not contain a usable sign-in token or authorization code. Add vicpro://auth/callback to Supabase Auth Redirect URLs, then request a new email.');const {error}=await supabase.auth.verifyOtp({token_hash:tokenHash,type:type as any});if(error)throw error;}}setOtpSent(false);setOtp('');setError('');speakStatus('Email verification complete. You are signed in to VicPro Phone.');}catch(e:any){const message=e.message||'Could not complete email verification.';setError(message);speakStatus(message);}});return()=>unsubscribe?.();},[]);
 useEffect(()=>{
  if(!supabase){setAuthInitialised(true);return;}
  let mounted=true;
  void supabase.auth.getSession().then(({data,error})=>{
   if(!mounted)return;
   if(error)setError('Your saved VicPro sign-in could not be restored. Please sign in again. '+error.message);
   setSession(data.session);
   setAuthInitialised(true);
  }).catch((error:any)=>{
   if(!mounted)return;
   setError('VicPro Phone could not check your saved sign-in. You can still try signing in. '+(error?.message||''));
   setAuthInitialised(true);
  });
  const {data:{subscription}}=supabase.auth.onAuthStateChange((event,nextSession)=>{
   setSession(nextSession);
   setAuthInitialised(true);
   if(event==='PASSWORD_RECOVERY'){
    setAuthRecoveryStep('password');setRecoveryLinkSent(false);setError('');setAuthNotice('Your password reset link has been verified. Choose a new password below.');
    window.setTimeout(()=>document.getElementById('recovery-new-password')?.focus(),100);
   }
  });
  return()=>{mounted=false;subscription.unsubscribe();};
 },[]);
 useEffect(()=>{
  if(!configured||!authInitialised)return;
  const timer=window.setTimeout(()=>{
   if(session){
    accountMenuSummaryRef.current?.focus();
    const identity=session.user?.email||session.user?.phone||'your VicPro account';
    const status=session.user?.is_anonymous
      ?'VicPro Phone is open. You are already signed in with a temporary guest account. To use your registered account, open Account menu and choose Sign out.'
      :'Welcome back to VicPro Phone. You are already signed in as '+identity+'. To switch accounts, open Account menu and choose Sign out.';
    speakStatus(status);
   }else if(mode==='login'){
    document.querySelector<HTMLInputElement>('#account-identity')?.focus();
    speakStatus('VicPro Phone sign-in screen. The email address or previously verified phone number field is focused. Enter your details, or press Tab to Create account.');
   }else{
    document.querySelector<HTMLInputElement>('#display-name')?.focus();
    speakStatus('VicPro Phone account creation screen. The Your name field is focused.');
   }
  },120);
  return()=>window.clearTimeout(timer);
 },[configured,authInitialised,session?.user?.id,mode]);
 useEffect(()=>{if(!session||!supabase||(session as any).provider_token===undefined)return;const pending=localStorage.getItem('vicpro-google-import-pending');if(pending===session.user.id)void importGoogleContactsFromSession(session);},[session?.user?.id,(session as any)?.provider_token]);
  useEffect(()=>{if(!session||!supabase)return;const alertChannel=supabase.channel('message-alerts:'+session.user.id).on('postgres_changes',{event:'INSERT',schema:'public',table:'messages'},payload=>{const received=payload.new as Msg;if(received.sender_id===session.user.id)return;if(notificationMutes[received.conversation_id])return;const conversationIsOpen=!document.hidden&&document.visibilityState==='visible'&&active?.id===received.conversation_id;if(conversationIsOpen)return;const relatedChat=chats.find(item=>item.id===received.conversation_id);if(received.message_type==='post'&&relatedChat?.is_group){setAnnouncement('New group post in '+relatedChat.title+'.');if(groupPostSoundEnabled&&!notificationsMutedRef.current)scheduleGroupPostTone();showSystemNotification('New group post',showMessagePreview&&received.body?received.body:'A new post was shared in '+relatedChat.title+'. Open VicPro Phone to view it.',received.conversation_id);}else{setAnnouncement('New VicPro message received.');void playMessageSound('received');showSystemNotification('New VicPro message',showMessagePreview&&received.body?received.body:'You have received a new message. Open VicPro Phone to read it.',received.conversation_id);}}).subscribe();return()=>{void supabase.removeChannel(alertChannel);};},[session?.user?.id,active?.id,notificationsEnabled,receivedSound,notificationMutes,chats,groupPostSoundEnabled,showMessagePreview]);
 useEffect(()=>{
  if(!session||!supabase)return;
  const receiptsChannel=supabase.channel('message-receipt-delivery:'+session.user.id)
   .on('postgres_changes',{event:'INSERT',schema:'public',table:'message_receipts',filter:'recipient_id=eq.'+session.user.id},({new:row})=>{
    const receipt=row as MessageReceipt;
    const visible=active?.id===receipt.conversation_id&&document.visibilityState==='visible';
    if(receipt.read_at)return;
    const now=new Date().toISOString();
    const patch:any={delivered_at:receipt.delivered_at||now};
    if(visible)patch.read_at=now;
    void supabase.from('message_receipts').update(patch).eq('message_id',receipt.message_id).eq('recipient_id',session.user.id);
    if(visible)void markConversationRead(receipt.conversation_id);
    void loadChats();
   }).subscribe();
  const callHistoryChannel=supabase.channel('call-history-refresh:'+session.user.id)
   .on('postgres_changes',{event:'*',schema:'public',table:'call_history',filter:'caller_id=eq.'+session.user.id},()=>void loadCallHistory())
   .on('postgres_changes',{event:'*',schema:'public',table:'call_history',filter:'callee_id=eq.'+session.user.id},()=>void loadCallHistory())
   .subscribe();
  return()=>{
   void supabase.removeChannel(receiptsChannel);
   void supabase.removeChannel(callHistoryChannel);
  };
 },[session?.user?.id,active?.id]);
 useEffect(()=>{
  if(!session||!supabase)return;
  void loadProfile();
  void loadChats();
  void loadCallHistory();
  setCallSignalReady(false);
  channel.current=null;
  const callChannel=supabase.channel('call-signals:'+session.user.id)
   .on('postgres_changes',{event:'INSERT',schema:'public',table:'call_signals',filter:'callee_id=eq.'+session.user.id},({new:signal})=>handleSignal(signal))
   .subscribe(status=>{
    if(status==='SUBSCRIBED'){
     channel.current=callChannel;
     setCallSignalReady(true);
     setAnnouncement('VicPro incoming-call connection is ready.');
    }else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT'||status==='CLOSED'){
     channel.current=null;
     setCallSignalReady(false);
     setAnnouncement('VicPro incoming-call connection is reconnecting. Keep this page open.');
    }
   });
  const membershipChannel=supabase.channel('conversation-members:'+session.user.id)
   .on('postgres_changes',{event:'INSERT',schema:'public',table:'conversation_members',filter:'user_id=eq.'+session.user.id},()=>{
    void loadChats();
    setAnnouncement('A new conversation is ready.');
   }).subscribe();
  return()=>{
   channel.current=null;
   setCallSignalReady(false);
   void supabase.removeChannel(callChannel);
   void supabase.removeChannel(membershipChannel);
  };
 },[session?.user?.id]);
 
 useEffect(()=>{
  const userId=session?.user?.id||null;
  const previousUserId=previousCallSessionUserRef.current;
  if(previousUserId&&previousUserId!==userId){
   const hadCall=!!(call||incoming||callPeer.current||pc.current||localStream.current);
   if(hadCall)endCall(false,'','ended');else callGenerationRef.current+=1;
  }
  previousCallSessionUserRef.current=userId;
 },[session?.user?.id]);
 useEffect(()=>{
  const cleanupMedia=()=>{
   callGenerationRef.current+=1;stopRingtone();stopOutgoingRingback();
   if(callTimeoutRef.current!==null){window.clearTimeout(callTimeoutRef.current);callTimeoutRef.current=null;}
   const screen=screenStreamRef.current;screenStreamRef.current=null;screenSenderRef.current=null;
   if(screen)screen.getTracks().forEach(track=>track.stop());
   pc.current?.close();pc.current=null;
   localStream.current?.getTracks().forEach(track=>track.stop());localStream.current=null;
   if(remoteAudio.current){remoteAudio.current.pause();remoteAudio.current.srcObject=null;}
   if(remoteVideo.current){remoteVideo.current.pause();remoteVideo.current.srcObject=null;}
   if(localVideo.current)localVideo.current.srcObject=null;
   callPeer.current=null;pendingCandidates.current=[];
  };
  window.addEventListener('pagehide',cleanupMedia);
  return()=>{window.removeEventListener('pagehide',cleanupMedia);cleanupMedia();};
 },[]);
 useEffect(()=>{if(showAttachMenu){window.setTimeout(()=>document.querySelector<HTMLButtonElement>('.attachment-menu button')?.focus(),0);}},[showAttachMenu]);
 useEffect(()=>{if(showEmojiPicker){window.setTimeout(()=>document.querySelector<HTMLInputElement>('#emoji-search')?.focus(),0);}},[showEmojiPicker]);
 useEffect(()=>{
  const handler=(event:KeyboardEvent)=>{
   if(event.metaKey)return;
   const key=event.key.toLowerCase();
   const appChord=event.ctrlKey&&event.altKey;
   if(appChord&&!event.repeat){
    if(event.shiftKey&&key==='m'&&active?.id){event.preventDefault();event.stopPropagation();setTab('chats');window.setTimeout(()=>messageInputRef.current?.focus(),80);return;}
    if(key==='v'&&active?.id){event.preventDefault();event.stopPropagation();if(callShortcutTimerRef.current!==null){window.clearTimeout(callShortcutTimerRef.current);callShortcutTimerRef.current=null;void startCall('video');}else{callShortcutTimerRef.current=window.setTimeout(()=>{callShortcutTimerRef.current=null;void startCall('voice');},360);}return;}
    if(key==='e'&&call){event.preventDefault();event.stopPropagation();void endCall();return;}
    if(event.key==='Enter'&&incoming){event.preventDefault();event.stopPropagation();void acceptCall();return;}
    if(event.key==='Backspace'&&incoming){event.preventDefault();event.stopPropagation();declineCall();return;}
    if(key==='a'){event.preventDefault();event.stopPropagation();openStartNewChat();return;}
    if(key==='d'&&active?.id){event.preventDefault();event.stopPropagation();openStartNewChat();return;}
    if(key==='m'&&call){event.preventDefault();event.stopPropagation();toggleMicrophone();return;}
    if(key==='c'&&call==='video'){event.preventDefault();event.stopPropagation();toggleCamera();return;}
    if(key==='s'&&call){event.preventDefault();event.stopPropagation();if(screenSharing)void stopScreenShare();else void startScreenShare();return;}
   }
   if((event.ctrlKey&&event.key==='/')||event.key==='F1'){event.preventDefault();setShowShortcuts(true);return;}
   if(event.key==='Escape'){
    if(incoming||call)return;
    const accountMenu=document.querySelector<HTMLDetailsElement>('.account-dropdown[open]');
    if(accountMenu){accountMenu.removeAttribute('open');panelReturnRef.current=[];setTab('home');setActive(null);setInboxView('all');setAnnouncement('Escape pressed. Returned to the VicPro Home screen.');event.preventDefault();event.stopPropagation();window.setTimeout(()=>document.getElementById('home-navigation')?.focus(),50);return;}
    if(showShortcuts){setShowShortcuts(false);event.preventDefault();event.stopPropagation();return;}
    if(badFeedbackIndex!==null){const feedbackIndex=badFeedbackIndex;setBadFeedbackIndex(null);setBadFeedbackReason('');setBadFeedbackSuggestion('');event.preventDefault();event.stopPropagation();window.setTimeout(()=>document.getElementById('assistant-bad-feedback-open-'+feedbackIndex)?.focus(),60);return;}
    if(assistantFeedbackReplyTo){const replyId=assistantFeedbackReplyTo;setAssistantFeedbackReplyTo(null);setAssistantFeedbackReplyText('');event.preventDefault();event.stopPropagation();window.setTimeout(()=>document.getElementById('assistant-feedback-menu-'+replyId)?.focus(),50);return;}
    if(showAddParticipants){setShowAddParticipants(false);setGroupSelection([]);setGroupNameDraft('');setShowGroupContactPicker(false);event.preventDefault();event.stopPropagation();return;}
    if(showAttachMenu){setShowAttachMenu(false);event.preventDefault();event.stopPropagation();return;}
    if(showEmojiPicker){setShowEmojiPicker(false);event.preventDefault();event.stopPropagation();return;}
    if(groupManagerOpen){setGroupManagerOpen(false);setGroupManageMode('menu');event.preventDefault();event.stopPropagation();return;}
    if(groupRenameTarget){setGroupRenameTarget(null);event.preventDefault();event.stopPropagation();return;}
    if(messageMenuFor){const menuFor=messageMenuFor;setMessageMenuFor(null);setReactingTo(null);window.setTimeout(()=>messageMenuButtonRefs.current[menuFor]?.focus(),0);event.preventDefault();event.stopPropagation();return;}
    if(tab==='assistant-feedback-inbox'){setTab('assistant-menu');setAnnouncement('AI feedback inbox closed. VicPro AI Assistant menu.');event.preventDefault();event.stopPropagation();window.setTimeout(()=>assistantMenuButtonRefs.current[3]?.focus(),50);return;}
    if(['assistant-settings','assistant','assistant-menu','chat-settings'].includes(tab)){stopAssistantReadAloud(false);panelReturnRef.current=[];setTab('home');setActive(null);setInboxView('all');setAnnouncement('Escape pressed. Returned to the VicPro Home screen.');event.preventDefault();event.stopPropagation();window.setTimeout(()=>document.getElementById('home-navigation')?.focus(),50);return;}
    if(['language','settings','system-settings','notifications','profile','groups','group-settings','chat-settings','conversation-menu','media','newchat','chats','contacts','calls','super-admin','upgrade'].includes(tab)){panelReturnRef.current=[];setTab('home');setActive(null);setInboxView('all');setShowShortcuts(false);setAnnouncement('Escape pressed. Returned to the VicPro Home screen.');event.preventDefault();event.stopPropagation();window.setTimeout(()=>document.getElementById('home-navigation')?.focus(),50);return;}
   }
  };
  window.addEventListener('keydown',handler,true);
  return()=>window.removeEventListener('keydown',handler,true);
 },[active?.id,tab,call,incoming,screenSharing,notificationsMuted,messageMenuFor,showShortcuts,showAddParticipants,showAttachMenu,showEmojiPicker,groupManagerOpen,groupRenameTarget,badFeedbackIndex,assistantFeedbackReplyTo]);
useEffect(()=>{if(!active?.is_group)setGroupPostMode(false);},[active?.id,active?.is_group]);
 async function loadProfile(){if(!supabase||!session)return; let {data}=await supabase.from('profiles').select('*').eq('id',session.user.id).maybeSingle(); if(!data){const p={id:session.user.id,display_name:session.user.user_metadata?.display_name||session.user.email?.split('@')[0]||'VicPro user',email:session.user.email||null,phone:session.user.phone,preferred_language:language}; await supabase.from('profiles').upsert(p); data=p;}const deviceLanguage=localStorage.getItem('vicpro-language')||language||'en';const savedLanguage=SUPPORTED_LANGUAGE_CODES.includes(data.preferred_language as any)?data.preferred_language:SUPPORTED_LANGUAGE_CODES.includes(deviceLanguage as any)?deviceLanguage:'en';setLanguage(savedLanguage);localStorage.setItem('vicpro-language',savedLanguage);if(data.preferred_language!==savedLanguage){const {error:languageError}=await supabase.from('profiles').update({preferred_language:savedLanguage}).eq('id',session.user.id);if(!languageError)data={...data,preferred_language:savedLanguage};else setAnnouncement('Your language is active on this device, but the account preference could not be saved.');}setProfile({...data,preferred_language:savedLanguage});setProfileNameDraft(data.display_name||'');void loadSavedContacts();void loadAddressBookContacts();}
 async function loadChats(){
 if(!supabase||!session)return;
 const {data,error}=await supabase.from('conversation_members').select('conversation_id,conversations(id,title,updated_at,is_group,created_by)').eq('user_id',session.user.id);
 if(error){setError('Your conversations could not be loaded: '+error.message);return;}
 const rows=data||[];
 const ids=Array.from(new Set(rows.map((row:any)=>row.conversation_id).filter(Boolean)));
 if(!ids.length){setChats([]);return;}
 const [participantResult,peerResult,readResult,incomingResult,latestResult]=await Promise.all([
  supabase.from('conversation_members').select('conversation_id,user_id').in('conversation_id',ids).neq('user_id',session.user.id),
  supabase.rpc('list_conversation_peer_profiles',{target_conversation_ids:ids}),
  supabase.from('conversation_read_states').select('conversation_id,last_read_at').eq('user_id',session.user.id).in('conversation_id',ids),
  supabase.from('messages').select('conversation_id,created_at').in('conversation_id',ids).neq('sender_id',session.user.id).order('created_at',{ascending:false}).limit(1000),
  supabase.from('messages').select('conversation_id,body,created_at').in('conversation_id',ids).order('created_at',{ascending:false}).limit(1000)
 ]);
 if(participantResult.error)setAnnouncement('Some conversation participants could not be matched to their chats.');
 if(peerResult.error)setAnnouncement('Names and email addresses for some conversations could not be loaded.');
 if(readResult.error)setAnnouncement('Unread message counts may be incomplete until the inbox refreshes.');
 if(incomingResult.error||latestResult.error){setError('The latest messages could not be loaded: '+(incomingResult.error?.message||latestResult.error?.message||''));return;}
 const savedById=new Map<string,Profile>(savedContacts.map(person=>[person.id,person] as [string,Profile]));
 const peersByConversation=new Map<string,Profile>();
 for(const peer of (peerResult.data||[]) as any[]){peersByConversation.set(peer.conversation_id,{id:peer.id,display_name:peer.display_name,email:peer.email,phone:peer.phone,avatar_url:peer.avatar_url,vicpro_id:peer.vicpro_id} as Profile);}
 const peerByConversation=new Map<string,string>();
 for(const member of (participantResult.data||[]) as any[]){if(!peerByConversation.has(member.conversation_id))peerByConversation.set(member.conversation_id,member.user_id);}
 const readTimes=new Map<string,number>((readResult.data||[]).map((item:any)=>[item.conversation_id,Date.parse(item.last_read_at)]));
 const unread=new Map<string,number>();
 const latestByConversation=new Map<string,{body:string;created_at:string}>();
 for(const message of latestResult.data||[]){
  if(!latestByConversation.has(message.conversation_id))latestByConversation.set(message.conversation_id,message);
 }
 for(const message of incomingResult.data||[]){
  if(Date.parse(message.created_at)>(readTimes.get(message.conversation_id)||0)){
   unread.set(message.conversation_id,(unread.get(message.conversation_id)||0)+1);
  }
 }
 const out:Chat[]=[];
 for(const row of rows){
  const conversation:any=row.conversations;if(!conversation)continue;
  const peerId=peerByConversation.get(conversation.id);
  const other=!conversation.is_group&&peerId?(peersByConversation.get(conversation.id)||savedById.get(peerId)):undefined;
  const last=latestByConversation.get(conversation.id);
  out.push({...conversation,title:conversation.title||other?.display_name||'Conversation',other,last_message:last?.body,updated_at:last?.created_at||conversation.updated_at,unread:unread.get(conversation.id)||0});
 }
 setChats(out.sort((a,b)=>Date.parse(b.updated_at||'')-Date.parse(a.updated_at||'')));
}
async function markConversationRead(conversationId:string){
 if(!supabase||!session||!conversationId)return;
 const {error}=await supabase.rpc('mark_conversation_read',{p_conversation_id:conversationId});
 if(error){setAnnouncement('The conversation opened, but its read receipt could not be saved. '+error.message);return;}
 void loadChats();
}
async function loadCallHistory(){
 if(!supabase||!session)return;
 const {data,error}=await supabase.from('call_history').select('*').order('started_at',{ascending:false}).limit(100);
 if(error){setError('Call history could not be loaded: '+error.message);return;}
 setCallHistory(data||[]);
}
async function updateCallHistory(callId:string,status:string){
 if(!supabase)return;
 const patch:any={status};
 if(status==='answered')patch.answered_at=new Date().toISOString();
 if(['missed','rejected','ended','failed'].includes(status))patch.ended_at=new Date().toISOString();
 const {error}=await supabase.from('call_history').update(patch).eq('call_id',callId);
 if(error)setAnnouncement('Call status could not be updated in call history.');
 void loadCallHistory();
}
async function sendPasswordRecoveryCode(){
 if(!supabase){setError('Connect your Supabase project first.');return;}
 const email=identity.trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){setError('Enter the email address registered to your VicPro account.');return;}
 setBusy(true);setError('');setAuthNotice('');
 try{const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:getAuthRedirectUrl()});if(error)throw error;setIdentity(email);setRecoveryLinkSent(true);setAuthRecoveryStep('email');setAuthNotice('A password reset link has been requested. Open the link in your email to return to VicPro Phone and set a new password.');setAnnouncement('A password reset link has been requested. Check your email inbox.');}
 catch(e:any){const message=e?.message||'The recovery email could not be requested.';setError(message);setAnnouncement(message);}
 finally{setBusy(false);}
}
async function saveRecoveredPassword(){
 if(!supabase)return;if(recoveryPassword.length<8||!/(?=.*[A-Za-z])(?=.*\d)/.test(recoveryPassword)){setError('Use at least eight characters, including at least one letter and one number.');return;}
 if(recoveryPassword!==recoveryConfirmPassword){setError('The new password and confirmation do not match.');return;}
 setBusy(true);setError('');setAuthNotice('');
 try{const {error}=await supabase.auth.updateUser({password:recoveryPassword});if(error)throw error;const {data,error:sessionError}=await supabase.auth.getSession();if(sessionError)throw sessionError;if(!data.session)throw new Error('Your password was changed, but the verified sign-in session is no longer active. Sign in with your new password.');setSession(data.session);setAuthRecoveryStep(null);setAuthMode('password');setPassword('');setConfirmPassword('');setRecoveryLinkSent(false);setRecoveryPassword('');setRecoveryConfirmPassword('');setShowPassword(false);setShowConfirmPassword(false);setShowRecoveryPassword(false);setShowRecoveryConfirmPassword(false);setTab('home');setActive(null);setInboxView('all');setAnnouncement('Your password has been changed. VicPro Phone has opened your account. You can sign out at any time and use your new password.');window.setTimeout(()=>document.getElementById('home-navigation')?.focus(),100);}
 catch(e:any){const message=e?.message||'The new password could not be saved.';setError(message);setAnnouncement(message);}
 finally{setBusy(false);}
}
async function auth(){if(!supabase){setError('Connect your Supabase project first. See docs/SETUP.md in the repository.');return;}setBusy(true);setError('');setAuthNotice('');try{const enteredIdentity=identity.trim();const looksLikePhone=/^\+?[0-9][0-9\s().-]{6,}$/.test(enteredIdentity);if(looksLikePhone){if(mode==='signup')throw new Error('Create your VicPro account using an email address. You can add a verified phone number later.');const phone=enteredIdentity.replace(/[\s().-]/g,'');if(!/^\+[1-9]\d{7,14}$/.test(phone))throw new Error('Enter your phone number with its country code, for example +254712345678.');const {error}=await supabase.auth.signInWithPassword({phone,password});if(error)throw error;setIdentity('');setPassword('');speakStatus('You are signed in to VicPro Phone.');return;}const email=enteredIdentity.toLowerCase();
if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){
 if(mode==='signup'||authMode!=='password')throw new Error('Use an email address to create an account or request email verification. VicPro ID is available when signing in.');
 if(password.length<8)throw new Error('Use your account password. It must contain at least eight characters.');
 const {data,error:lookupError}=await supabase.functions.invoke('vicpro-login',{body:{vicproId:enteredIdentity,password}});
 if(lookupError||!data?.session?.access_token||!data?.session?.refresh_token)throw new Error(data?.error||'The VicPro ID or password is incorrect.');
 const {error:sessionError}=await supabase.auth.setSession({access_token:data.session.access_token,refresh_token:data.session.refresh_token});
 if(sessionError)throw sessionError;
 setIdentity('');setPassword('');
 speakStatus('You are signed in to VicPro Phone using your VicPro ID.');
 return;
}if(authMode==='password'){if(password.length<8)throw new Error('Use a password with at least eight characters.');if(mode==='signup'&&!/(?=.*[A-Za-z])(?=.*\d)/.test(password))throw new Error('For this account, your password must include at least one letter and at least one number.');if(mode==='signup'){if(!displayName.trim())throw new Error('Enter your name before creating your VicPro Phone account.');if(password!==confirmPassword)throw new Error('The password and confirmation do not match.');const {data,error}=await supabase.auth.signUp({email,password,options:{data:{display_name:displayName.trim()},emailRedirectTo:getAuthRedirectUrl()}});if(error)throw error;if(data.session){speakStatus('Your VicPro Phone account has been created and you are signed in.');}else{setMode('login');setAuthMode('password');setPassword('');setConfirmPassword('');setAuthNotice('Your account has been created. Check your email and confirm your address. Then sign in here with your email address and password.');speakStatus('Your account has been created. Check your email and confirm your address. Then sign in here with your email address and password.');}}else{const {error}=await supabase.auth.signInWithPassword({email,password});if(error)throw error;setIdentity('');setPassword('');speakStatus('You are signed in to VicPro Phone.');}}else if(!otpSent){if(mode==='signup'&&!displayName.trim())throw new Error('Enter your name before creating your VicPro Phone account.');const options:any={shouldCreateUser:mode==='signup',data:{display_name:displayName.trim()||email.split('@')[0]},emailRedirectTo:getAuthRedirectUrl()};const {error}=await supabase.auth.signInWithOtp({email,options});if(error)throw error;setIdentity(email);setOtpSent(true);speakStatus('A VicPro verification email was requested for '+email+'. Enter the verification code, or open the confirmation link.');}else{const code=otp.trim().replace(/\s/g,'');if(!/^\d{6,8}$/.test(code))throw new Error('Enter the six to eight digit verification code from your email.');const {error}=await supabase.auth.verifyOtp({email,token:code,type:'email'});if(error)throw error;setOtpSent(false);setOtp('');setError('');speakStatus('Email verification complete. You are signed in to VicPro Phone.');}}catch(e:any){setAuthNotice('');let message=e.message||'Sign-in failed';const code=e.code||e.error_code||'';if(code==='over_email_send_rate_limit'||/email rate limit exceeded/i.test(message)){message='Supabase has reached its hourly email-sending allowance. Please stop requesting new confirmation messages for now. An earlier request may already have created your account; try Sign in after checking for a confirmation email. Sending confirmation emails to all public addresses requires an approved SMTP provider, which has not been enabled or paid for.';}else if(code==='email_address_not_authorized'||/email_address_not_authorized/i.test(message)){message='Supabase’s built-in test email sender only delivers to addresses belonging to the project organisation. A public address needs an approved SMTP provider. No paid email service has been enabled.';}else if(/Password should contain/i.test(message)){message='This project requires at least one letter and one number in your password. Use at least eight characters.';}else if(/redirect.*(allow|whitelist)|not allowed/i.test(message)){message='Email return address is not allowed yet. In Supabase Authentication URL Configuration, add this exact redirect URL: '+getAuthRedirectUrl()+'. Then request a new email. https://supabase.com/dashboard/project/xymfeqnmostkwfhdqufm/auth/url-configuration';}else if(/rate.?limit|too many requests/i.test(message)){message='Too many verification requests were made. Stop retrying and wait for the account-specific cooldown before requesting another email. '+message;}setError(message);speakStatus(message);}finally{setBusy(false);}}
 async function signInWithProvider(provider:'google'|'azure'|'apple'){
 if(!supabase)return;
 setBusy(true);setError('');
 const providerName=provider==='azure'?'Microsoft':provider==='apple'?'Apple':'Google';
 try{
  // Check the project's public Auth settings first so users see an actionable
  // message in VicPro instead of being sent to Supabase's raw provider error page.
  // The endpoint exposes only enabled/disabled flags, never provider secrets.
  if(url&&key){
   try{
    const settingsBaseUrl=url.endsWith('/')?url.slice(0,-1):url;
    const settingsResponse=await fetch(settingsBaseUrl+'/auth/v1/settings',{headers:{apikey:key,Accept:'application/json'},cache:'no-store'});
    if(settingsResponse.ok){
     const authSettings=await settingsResponse.json();
     if(authSettings?.external?.[provider]===false){
      throw new Error(providerName+' provider is not enabled in Supabase. Open Authentication → Sign In / Providers, enable '+providerName+', and enter its Client ID and Client Secret there. Then retry.');
     }
    }
   }catch(settingsError:any){
    if(/provider is not enabled/i.test(settingsError?.message||''))throw settingsError;
    // A transient settings-endpoint failure must not block the normal OAuth flow.
   }
  }
  const desktop=!!window.vicpro?.platform;
  const scopes=provider==='google'?'openid email profile':provider==='apple'?'email name':'email';
  const queryParams=provider==='google'?{prompt:'select_account'}:undefined;
  const {data,error}=await supabase.auth.signInWithOAuth({provider,options:{
    redirectTo:getAuthRedirectUrl(),scopes,queryParams,skipBrowserRedirect:true
  }});
  if(error)throw error;
  if(!data.url)throw new Error(providerName+' sign-in did not return an authorization address. Check that the provider is enabled in Supabase.');
  if(desktop){
   if(!window.vicpro?.openExternalAuth)throw new Error('The secure external-browser sign-in helper is missing. Update VicPro Phone and try again.');
   await window.vicpro.openExternalAuth(data.url);
  }else{
   window.location.assign(data.url);
  }
  setAnnouncement('Opening '+providerName+' sign-in in a secure browser window.');
 }catch(e:any){
  const msg=e?.message||'Could not start '+providerName+' sign-in.';
  const friendly=/provider.*(not enabled|disabled)|unsupported provider|provider.*not found/i.test(msg)
    ?providerName+' sign-in is not enabled in Supabase yet. Enable '+providerName+' under Authentication → Sign In / Providers and add its application Client ID and secret. Do not paste provider secrets into the VicPro app.'
    :/redirect.*(allow|whitelist)|not allowed|redirect_uri_mismatch/i.test(msg)
      ?'The '+providerName+' sign-in return address is not allowed. Add the VicPro website and desktop callback to Supabase Authentication URL Configuration, then try again.'
      :msg;
  setError(friendly);setAnnouncement(friendly);speakStatus(friendly);
 }finally{setBusy(false);}
}
 async function resendVerification(){if(!supabase||method!=='email'||authMode!=='code')return;const email=identity.trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){speakStatus('Enter a complete email address before requesting another verification email.');return;}setBusy(true);setError('');try{const options:any={shouldCreateUser:mode==='signup',data:{display_name:displayName.trim()||email.split('@')[0]}};options.emailRedirectTo=getAuthRedirectUrl();const {error}=await supabase.auth.signInWithOtp({email,options});if(error)throw error;setOtp('');speakStatus('A new VicPro verification email has been requested.');}catch(e:any){const raw=e.message||'';const message=/email rate limit exceeded/i.test(raw)?'Supabase has reached its hourly email-sending allowance. Stop retrying for now. An account may already exist; check your inbox and try Sign in after confirmation. An approved SMTP provider is required for reliable public email delivery.':/email_address_not_authorized/i.test(raw)?'Supabase’s built-in test email sender only delivers to addresses belonging to the project organisation. A public address needs an approved SMTP provider.':/redirect.*(allow|whitelist)|not allowed/i.test(raw)?'Email return address is not allowed yet. Add this exact URL to Supabase Authentication URL Configuration: '+getAuthRedirectUrl()+'. '+ 'https://supabase.com/dashboard/project/xymfeqnmostkwfhdqufm/auth/url-configuration':/rate.?limit|too many requests/i.test(raw)?'Too many verification requests were made. Stop retrying and wait for the account-specific cooldown before requesting another email. '+raw:(raw||'Could not resend the verification email.');setError(message);speakStatus(message);}finally{setBusy(false);}}
  async function openChat(other:Profile){
 if(!supabase||!session)return;
 setBusy(true);
 try{
  const {data:found,error:findError}=await supabase.rpc('get_or_create_direct_conversation',{other_user_id:other.id});
  if(findError)throw findError;
  let id=found as string;
  if(!id){
   const {data:c,error}=await supabase.from('conversations').insert({title:other.display_name,created_by:session.user.id}).select().single();
   if(error)throw error;
   id=c.id;
   const {error:memberError}=await supabase.from('conversation_members').insert([{conversation_id:id,user_id:session.user.id},{conversation_id:id,user_id:other.id}]);
   if(memberError)throw memberError;
  }
  const contact={...other,display_name:other.display_name||other.email||other.phone||'VicPro contact'} as Profile;
  const chat:Chat={id,title:contact.display_name,other:contact};
  setActive(chat);setTab('chats');setInboxView('all');
  await loadMessages(chat);
  void loadChats();
 }catch(e:any){setError(e.message||'The conversation could not be opened.');}
 finally{setBusy(false);}
}
 async function loadMessages(c:Chat){
 if(!supabase||!session)return;
 void loadConversationMute(c.id);
 const {data,error}=await supabase.from('messages').select('*').eq('conversation_id',c.id).order('created_at');
 if(error){setError(error.message);return;}
 const rows=(data||[]) as Msg[];
 if(!rows.length){setMessages([]);setMessageReactions({});void markConversationRead(c.id);return;}
 const ids=rows.map(x=>x.id);
 const [filesResult,receiptResult,reactionResult,hiddenResult]=await Promise.all([
  supabase.from('message_attachments').select('*').in('message_id',ids),
  supabase.from('message_receipts').select('*').in('message_id',ids),
  supabase.from('message_reactions').select('*').in('message_id',ids),
  supabase.from('message_user_deletions').select('message_id').eq('conversation_id',c.id).eq('user_id',session.user.id)
 ]);
 if(filesResult.error)setError('Some attachments could not be loaded: '+filesResult.error.message);
 if(receiptResult.error)setError('Message delivery status could not be loaded: '+receiptResult.error.message);
 if(reactionResult.error)setError('Message reactions could not be loaded: '+reactionResult.error.message);
 if(hiddenResult.error)setError('Your hidden-message list could not be loaded: '+hiddenResult.error.message);
 const hiddenIds=new Set((hiddenResult.data||[]).map((item:any)=>item.message_id));
 const visibleRows=rows.filter(message=>!hiddenIds.has(message.id));
 const attachmentMap=new Map<string,Attachment>();
 const fileItems=(filesResult.data||[]) as Attachment[];
 const oneTimeIds=fileItems.filter(item=>item.view_once&&item.uploaded_by!==session.user.id).map(item=>item.id);
 const viewResult=oneTimeIds.length?await supabase.from('message_attachment_views').select('attachment_id,opened_at').eq('viewer_id',session.user.id).in('attachment_id',oneTimeIds):{data:[],error:null} as any;
 if(viewResult.error)setAnnouncement('Some one-time voice-message status could not be loaded.');
 const viewedMap=new Map<string,string>((viewResult.data||[]).map((view:any)=>[view.attachment_id,view.opened_at]));
 const attachmentsWithUrls=await Promise.all(fileItems.map(async item=>{
  const viewedAt=item.view_once&&item.uploaded_by!==session.user.id?viewedMap.get(item.id)||null:null;
  if(item.view_once&&item.uploaded_by!==session.user.id)return {...item,viewed_at:viewedAt};
  const parentMessage=rows.find(message=>message.id===item.message_id);
  const expirySeconds=parentMessage?.expires_at?Math.floor((new Date(parentMessage.expires_at).getTime()-Date.now())/1000):3600;
  if(parentMessage?.expires_at&&expirySeconds<=0)return {...item,viewed_at:viewedAt,signedUrl:undefined,playbackError:'This message has expired.'};
  const {data:signed,error:signedError}=await supabase.storage.from(item.bucket_id).createSignedUrl(item.object_path,Math.max(1,Math.min(3600,expirySeconds)));
  return {...item,viewed_at:viewedAt,signedUrl:signed?.signedUrl,playbackError:signedError?.message||(!signed?.signedUrl?'The private playback link could not be created.':null)};
 }));
 for(const item of attachmentsWithUrls)attachmentMap.set(item.message_id,item);
 const receiptGroups=new Map<string,MessageReceipt[]>();
 for(const item of (receiptResult.data||[]) as MessageReceipt[]){
  const group=receiptGroups.get(item.message_id)||[];
  group.push(item);receiptGroups.set(item.message_id,group);
 }
 const grouped:Record<string,MessageReaction[]>={};
 for(const item of (reactionResult.data||[]) as MessageReaction[])(grouped[item.message_id]||(grouped[item.message_id]=[])).push(item);
 setMessageReactions(grouped);
 setMessages(visibleRows.map(message=>{const receipts=receiptGroups.get(message.id)||[];return {...message,attachment:attachmentMap.get(message.id),receipt:receipts[0],receipts};}));
 void markConversationRead(c.id);
}
async function retryAttachmentPlayback(messageId:string){
 if(!supabase||!active)return;
 const message=messages.find(item=>item.id===messageId);
 const attachment=message?.attachment;
 if(!message||!attachment)return;
 if(attachment.playbackError==='This message has expired.'){speakStatus('This message has expired and cannot be played.');return;}
 const remaining=message.expires_at?Math.floor((new Date(message.expires_at).getTime()-Date.now())/1000):3600;
 if(message.expires_at&&remaining<=0){
  setMessages(old=>old.map(item=>item.id===messageId&&item.attachment?{...item,attachment:{...item.attachment,signedUrl:undefined,playbackError:'This message has expired.'}}:item));
  speakStatus('This message has expired and cannot be played.');return;
 }
 const {data:signed,error:signedError}=await supabase.storage.from(attachment.bucket_id).createSignedUrl(attachment.object_path,Math.max(1,Math.min(3600,remaining)));
 if(signedError||!signed?.signedUrl){
  const reason=signedError?.message||'Storage did not return a playback link.';
  setMessages(old=>old.map(item=>item.id===messageId&&item.attachment?{...item,attachment:{...item.attachment,playbackError:reason}}:item));
  speakStatus('VicPro could not reopen this media. '+reason);return;
 }
 setMessages(old=>old.map(item=>item.id===messageId&&item.attachment?{...item,attachment:{...item.attachment,signedUrl:signed.signedUrl,playbackError:null}}:item));
 speakStatus('Media link refreshed. Use the Play control to start playback.');
}
async function openViewOnceVoiceMessage(messageId:string){if(!supabase||!session)return;if(session.user.is_anonymous){speakStatus('View once voice messages are available to registered VicPro accounts. Sign in with your email account to open this message.');return;}const message=messages.find(item=>item.id===messageId);const attachment=message?.attachment;if(!message||!attachment||!attachment.view_once||message.sender_id===session.user.id)return;if(attachment.viewed_at){speakStatus('This view-once voice message has already been opened.');return;}const {data:signed,error:signedError}=await supabase.storage.from(attachment.bucket_id).createSignedUrl(attachment.object_path,300);if(signedError||!signed?.signedUrl){setError('This one-time voice message could not be opened.');return;}const {error:viewError}=await supabase.from('message_attachment_views').insert({attachment_id:attachment.id,viewer_id:session.user.id});if(viewError){if(viewError.code==='23505'){await loadMessages(active!);speakStatus('This view-once voice message has already been opened.');return;}setError('This one-time voice message could not be opened: '+viewError.message);return;}setMessages(old=>old.map(item=>item.id===messageId&&item.attachment?{...item,attachment:{...item.attachment,signedUrl:signed.signedUrl,viewed_at:new Date().toISOString()}}:item));speakStatus('Opening this voice message once. It will disappear from playback after it finishes.');}
 function finishViewOnceAudio(messageId:string){const audio=voiceMessageAudioRefs.current[messageId];if(audio){audio.pause();audio.removeAttribute('src');audio.load();}setMessages(old=>old.map(item=>item.id===messageId&&item.attachment?{...item,attachment:{...item.attachment,signedUrl:undefined}}:item));speakStatus('The view-once voice message has finished playing. It is no longer available to play again.');}
 function clearVoiceDraft(){if(voiceDraft?.url)URL.revokeObjectURL(voiceDraft.url);setVoiceDraft(null);setVoiceDraftViewOnce(false);setVoicePlaybackRate(1);}
 function pauseOrResumeVoiceRecording(){const recorder=voiceRecorderRef.current;if(!recorder)return;if(recorder.state==='recording'){recorder.pause();setIsVoicePaused(true);speakStatus('Voice recording paused.');}else if(recorder.state==='paused'){recorder.resume();setIsVoicePaused(false);speakStatus('Voice recording resumed.');}}
 async function toggleMessageReaction(messageId:string,emoji:string):Promise<boolean>{
 if(!supabase||!session||!active)return false;
 const {data:existing,error:lookupError}=await supabase.from('message_reactions').select('id').eq('message_id',messageId).eq('user_id',session.user.id).eq('emoji',emoji).maybeSingle();
 if(lookupError){setError('Could not check the reaction: '+lookupError.message);return false;}
 const result=existing
  ?await supabase.from('message_reactions').delete().eq('id',existing.id)
  :await supabase.from('message_reactions').insert({message_id:messageId,conversation_id:active.id,user_id:session.user.id,emoji});
 if(result.error){setError('Could not update the reaction: '+result.error.message);return false;}
 setReactingTo(null);await loadMessages(active);return true;
}
async function chooseMessageReaction(messageId:string,emoji:string){
 const updated=await toggleMessageReaction(messageId,emoji);
 setMessageMenuFor(null);setReactingTo(null);setMoreReactionsFor(null);
 if(updated){window.setTimeout(()=>{messageInputRef.current?.focus();speakStatus('Reaction updated. Message box focused.');},0);}
}
async function copyMessageText(message:Msg){
 const messageId=message.id;
 let copied=false;
 try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(message.body);copied=true;}}catch{}
 if(!copied){
  const temporary=document.createElement('textarea');
  temporary.value=message.body;temporary.setAttribute('readonly','');
  temporary.style.position='fixed';temporary.style.opacity='0';temporary.style.pointerEvents='none';
  document.body.appendChild(temporary);temporary.select();
  try{copied=document.execCommand('copy');}catch{copied=false;}
  temporary.remove();
 }
 setMessageMenuFor(null);setReactingTo(null);
 const messageStatus=copied?'Message copied to clipboard.':'VicPro Phone could not copy this message. Use your screen reader text-selection command to copy it.';
 setAnnouncement(messageStatus);speakStatus(messageStatus);
 window.setTimeout(()=>messageMenuButtonRefs.current[messageId]?.focus(),0);
}
async function downloadMessageAttachment(message:Msg){
 if(!supabase||!message.attachment)return;
 const attachment=message.attachment;
 if(attachment.view_once){speakStatus('View-once media cannot be downloaded.');return;}
 try{
  const {data,error}=await supabase.storage.from(attachment.bucket_id).download(attachment.object_path);
  if(error||!data)throw error||new Error('The file could not be downloaded.');
  const objectUrl=URL.createObjectURL(data),anchor=document.createElement('a');
  anchor.href=objectUrl;anchor.download=attachment.file_name||'VicPro-attachment';
  document.body.appendChild(anchor);anchor.click();anchor.remove();
  window.setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);
  setAnnouncement('Download started for '+attachment.file_name+'.');speakStatus('Download started for '+attachment.file_name+'.');
 }catch(error:any){const message=error?.message||'The attachment could not be downloaded.';setError(message);speakStatus(message);}
}
async function deleteMessageForMe(message:Msg){
 if(!supabase||!session)return;
 const {error}=await supabase.from('message_user_deletions').upsert({message_id:message.id,conversation_id:message.conversation_id,user_id:session.user.id},{onConflict:'message_id,user_id',ignoreDuplicates:true});
 if(error){setError('This message could not be removed from your view: '+error.message);return;}
 setMessages(old=>old.filter(item=>item.id!==message.id));
 setMessageMenuFor(null);setReactingTo(null);setMoreReactionsFor(null);
 setAnnouncement('Message deleted from your view.');speakStatus('Message deleted from your view.');
}
async function deleteMessageForEveryone(message:Msg){
 if(!supabase||!session||message.sender_id!==session.user.id)return;
 if(!window.confirm('Delete this message for everyone in the conversation?'))return;
 try{
  if(message.attachment){
   const {error:storageError}=await supabase.storage.from(message.attachment.bucket_id).remove([message.attachment.object_path]);
   if(storageError)throw new Error('The media file could not be removed: '+storageError.message);
  }
  const {error}=await supabase.from('messages').delete().eq('id',message.id).eq('sender_id',session.user.id);
  if(error)throw error;
  setMessages(old=>old.filter(item=>item.id!==message.id));
  setMessageMenuFor(null);setReactingTo(null);setMoreReactionsFor(null);
  setAnnouncement('Message deleted for everyone.');speakStatus('Message deleted for everyone.');void loadChats();
 }catch(error:any){setError('Could not delete message: '+(error?.message||'Please try again.'));}
}
async function forwardMessageToConversation(message:Msg,conversationId:string){
 if(!supabase||!session||message.attachment?.view_once)return;
 setBusy(true);setError('');
 let newMessageId:string|null=null,newObjectPath:string|null=null;
 try{
  if(!(await moderateMessageForSending(message.body||message.attachment?.file_name||'Shared attachment')))return;
  const {data:newMessage,error:messageError}=await supabase.from('messages').insert({conversation_id:conversationId,sender_id:session.user.id,body:message.body,forwarded_from_message_id:message.id,...getDisappearingMessagePayload()}).select().single();
  if(messageError||!newMessage)throw messageError||new Error('The forwarded message could not be created.');
  newMessageId=newMessage.id;
  const {data:members,error:membersError}=await supabase.from('conversation_members').select('user_id').eq('conversation_id',conversationId).neq('user_id',session.user.id);
  if(membersError)throw membersError;
  if(members?.length){
   const {error:receiptError}=await supabase.from('message_receipts').insert(members.map(member=>({message_id:newMessage.id,conversation_id:conversationId,recipient_id:member.user_id})));
   if(receiptError)throw receiptError;
  }
  if(message.attachment){
   const source=message.attachment,safeName=source.file_name.replace(/[^a-zA-Z0-9._-]/g,'_').slice(-100)||'attachment';
   newObjectPath=conversationId+'/'+newMessage.id+'/'+crypto.randomUUID()+'-'+safeName;
   const {error:copyError}=await supabase.storage.from(source.bucket_id).copy(source.object_path,newObjectPath);
   if(copyError)throw new Error('The attachment could not be copied: '+copyError.message);
   const {error:metadataError}=await supabase.from('message_attachments').insert({message_id:newMessage.id,conversation_id:conversationId,uploaded_by:session.user.id,bucket_id:source.bucket_id,object_path:newObjectPath,file_name:source.file_name,mime_type:source.mime_type,file_size:source.file_size,view_once:false});
   if(metadataError)throw new Error('The forwarded file could not be linked to its message: '+metadataError.message);
  }
  setForwardingMessage(null);setForwardSearch('');setMessageMenuFor(null);setMoreReactionsFor(null);
  setAnnouncement('Message forwarded successfully.');speakStatus('Message forwarded successfully.');void loadChats();
 }catch(error:any){
  if(newObjectPath&&message.attachment)await supabase.storage.from(message.attachment.bucket_id).remove([newObjectPath]).catch(()=>{});
  if(newMessageId)await supabase.from('messages').delete().eq('id',newMessageId);
  const messageText=error?.message||'The message could not be forwarded.';
  setError(messageText);speakStatus(messageText);
 }finally{setBusy(false);}
}
async function forwardMessageToContact(message:Msg,person:Profile){
 if(!supabase)return;
 const {data:conversationId,error}=await supabase.rpc('get_or_create_direct_conversation',{other_user_id:person.id});
 if(error||!conversationId){setError('Could not open a conversation with '+person.display_name+'. '+(error?.message||''));return;}
 await forwardMessageToConversation(message,conversationId as string);
}
async function createGroupConversation(){
 if(platformConfig?.feature_flags?.groups===false){speakStatus('Group conversations are temporarily disabled by the VicPro administrator.');return;}
 if(!supabase||!session)return;
 const people=savedContacts.filter(person=>groupSelection.includes(person.id));
 const title=groupNameDraft.trim();
 if(!title){speakStatus('Enter a name for the group.');return;}
 if(!people.length){speakStatus('Choose at least one contact for the group.');return;}
 if(people.length>7){setError('A group can contain up to eight people including you.');return;}
 setBusy(true);setError('');
 try{
  const {data,error}=await supabase.rpc('create_group_conversation',{participant_ids:people.map(person=>person.id),group_title:title});
  if(error)throw error;
  const groupChat:Chat={id:data as string,title,is_group:true,created_by:session.user.id};
  setActive(groupChat);setTab('chats');setInboxView('all');setShowAddParticipants(false);setShowGroupContactPicker(false);setGroupSelection([]);setGroupNameDraft('');
  await loadChats();await loadMessages(groupChat);await loadGroupMembers(groupChat);
  setAnnouncement('Group '+title+' was created. You are the group administrator. You can now open Group options to add or manage members.');
  speakStatus('Group '+title+' created successfully.');
 }catch(error:any){
  const message=error?.message||'The group could not be created.';
  setError(message);speakStatus(message);
 }finally{setBusy(false);}
}
function isGroupAdmin(group:Chat|null|undefined){return !!group&&!!session&&group.is_group===true&&group.created_by===session.user.id;}
function openGroupConversation(group:Chat){
 setActive(group);setTab('chats');setInboxView('all');setGroupPostMode(false);void loadMessages(group);void loadGroupMembers(group);
}
async function loadGroupMembers(group:Chat|null|undefined=active){
 if(!supabase||!group?.id||!group.is_group)return;
 const {data,error}=await supabase.rpc('list_group_member_profiles',{target_conversation_id:group.id});
 if(error){setError('Group members could not be loaded: '+error.message);return;}
 setGroupMembers(data||[]);
}
async function renameGroup(group:Chat,title:string){
 if(!supabase||!title.trim())return;
 const {error}=await supabase.rpc('rename_group_conversation',{target_conversation_id:group.id,new_title:title.trim()});
 if(error){setError('The group could not be renamed: '+error.message);speakStatus('The group could not be renamed.');return;}
 setGroupRenameTarget(null);await loadChats();
 if(active?.id===group.id)setActive({...group,title:title.trim()});
 speakStatus('Group renamed to '+title.trim()+'.');
}
async function deleteGroup(group:Chat){
 if(!supabase||!isGroupAdmin(group))return;
 if(!window.confirm('Delete the group '+group.title+' for all members? This also removes its conversation history and posts.'))return;
 const {error}=await supabase.rpc('delete_group_conversation',{target_conversation_id:group.id});
 if(error){setError('The group could not be deleted: '+error.message);speakStatus('The group could not be deleted.');return;}
 if(active?.id===group.id){setActive(null);setMessages([]);setTab('groups');}
 await loadChats();speakStatus('Group '+group.title+' deleted.');
}
async function addGroupMemberIds(ids:string[]){
 if(!supabase||!active?.is_group||!ids.length)return;
 setBusy(true);
 const {data,error}=await supabase.rpc('add_group_members',{target_conversation_id:active.id,member_ids:ids});
 setBusy(false);
 if(error){setError('Members could not be added: '+error.message);speakStatus('Members could not be added. '+error.message);return;}
 setGroupMemberSelection([]);setGroupContactResults([]);setGroupManageMode('menu');
 await loadGroupMembers(active);await loadChats();
 speakStatus((data||0)+' member'+(data===1?'':'s')+' added to '+active.title+'.');
}
async function removeGroupMemberIds(ids:string[],all=false){
 if(!supabase||!active?.is_group)return;
 setBusy(true);
 const {data,error}=await supabase.rpc('remove_group_members',{target_conversation_id:active.id,member_ids:ids,remove_all:all});
 setBusy(false);
 if(error){setError('Members could not be deleted: '+error.message);speakStatus(error.message);return;}
 setGroupMemberSelection([]);setGroupManageMode('menu');
 await loadGroupMembers(active);await loadChats();
 speakStatus((data||0)+' group members deleted.');
}
async function blockGroupMemberIds(ids:string[],all=false){
 if(!supabase||!active?.is_group)return;
 setBusy(true);
 const {data,error}=await supabase.rpc('block_group_members',{target_conversation_id:active.id,member_ids:ids,block_all:all});
 setBusy(false);
 if(error){setError('Members could not be blocked: '+error.message);speakStatus(error.message);return;}
 setGroupMemberSelection([]);setGroupManageMode('menu');
 await loadGroupMembers(active);await loadChats();
 speakStatus((data||0)+' group members blocked and removed. They cannot be added to this group again.');
}
async function findGroupContact(){
 if(!supabase||!groupContactQuery.trim())return;
 const {data,error}=await supabase.rpc('find_vicpro_contact',{contact_value:groupContactQuery.trim()});
 if(error){setError('Could not find the contact: '+error.message);return;}
 setGroupContactResults((data||[]) as Profile[]);
 if(!(data||[]).length)speakStatus('No registered VicPro account was found for that email address or phone number.');
 else speakStatus((data||[]).length+' registered contact results found. Choose Add beside the correct person.');
}
async function reportGroupContent(reportedId:string|null){
 if(!supabase||!active?.is_group)return;
 const reason=groupReportReason.trim();
 if(reason.length<3){speakStatus('Enter a reason for the report before submitting.');return;}
 const {error}=await supabase.rpc('report_group_content',{target_conversation_id:active.id,reported_member_id:reportedId,report_reason:reason});
 if(error){setError('The report could not be submitted: '+error.message);return;}
 setGroupReportReason('');setGroupReportTarget(null);setGroupManageMode('menu');
 speakStatus('Your report has been submitted to VicPro for review.');
}
async function loadConversationMute(conversationId:string){
 if(!supabase||!session)return;
 const {data,error}=await supabase.from('conversation_notification_settings').select('muted').eq('conversation_id',conversationId).eq('user_id',session.user.id).maybeSingle();
 if(error)return;
 setNotificationMutes(old=>({...old,[conversationId]:!!data?.muted}));
}
async function toggleConversationNotifications(group:Chat){
 if(!supabase||!session)return;
 const muted=!notificationMutes[group.id];
 const {error}=await supabase.from('conversation_notification_settings').upsert({conversation_id:group.id,user_id:session.user.id,muted,updated_at:new Date().toISOString()},{onConflict:'conversation_id,user_id'});
 if(error){setError('Notification preference could not be saved: '+error.message);return;}
 setNotificationMutes(old=>({...old,[group.id]:muted}));
 speakStatus(muted?'Notifications muted for '+group.title+'.':'Notifications enabled for '+group.title+'.');
}
async function openSelfChat(){if(!supabase||!session)return;setBusy(true);setError('');try{const {data,error}=await supabase.rpc('get_or_create_self_conversation');if(error)throw error;const chat:Chat={id:data as string,title:'Notes to myself'};setActive(chat);setTab('chats');await loadMessages(chat);await loadChats();setAnnouncement('Your personal message space is open. You can send yourself messages and attachments here.');}catch(e:any){setError('Could not open your personal chat: '+e.message);}finally{setBusy(false);}}
  async function syncSavedContactsToAddressBook(people:Profile[]){
  if(!supabase||!session||!people.length)return;
  if(addressBookSyncInFlightRef.current)await addressBookSyncInFlightRef.current;
  const task=(async()=>{
   const candidates=people.filter(person=>person.id!==session.user.id&&(!!person.email||!!person.phone));
   if(!candidates.length)return;
   const {data:existing,error}=await supabase.from('contact_entries').select('id,display_name,email,phone,source,google_resource_name,linked_user_id,created_at').eq('owner_id',session.user.id);
   if(error){setAnnouncement('Your automatic VicPro contact list could not be updated. '+error.message);return;}
   const current=(existing||[]) as AddressBookEntry[];
   const linkedIds=new Set(current.map(item=>item.linked_user_id).filter(Boolean) as string[]);
   const emails=new Set(current.map(item=>item.email?.trim().toLowerCase()).filter(Boolean) as string[]);
   const phones=new Set(current.map(item=>item.phone).filter(Boolean) as string[]);
   const additions=candidates.filter(person=>!linkedIds.has(person.id)&&!(person.email&&emails.has(person.email.trim().toLowerCase()))&&!(person.phone&&phones.has(person.phone)));
   let created:AddressBookEntry[]=[];
   if(additions.length){
    const {data:inserted,error:insertError}=await supabase.from('contact_entries').insert(additions.map(person=>({owner_id:session.user.id,display_name:person.display_name||person.email||person.phone||'VicPro contact',email:person.email||null,phone:person.phone||null,source:'manual',linked_user_id:person.id}))).select('id,display_name,email,phone,source,google_resource_name,linked_user_id,created_at');
    if(insertError){setAnnouncement('A conversation contact was saved, but its email address could not be added to your address book. '+insertError.message);return;}
    created=(inserted||[]) as AddressBookEntry[];
   }
   const combined=[...created,...current];
   const unique=new Map<string,AddressBookEntry>();
   for(const item of combined)unique.set(item.id,item);
   setAddressBookContacts(Array.from(unique.values()).sort((a,b)=>Date.parse(b.created_at||'')-Date.parse(a.created_at||'')));
  })();
  addressBookSyncInFlightRef.current=task;
  try{await task;}finally{if(addressBookSyncInFlightRef.current===task)addressBookSyncInFlightRef.current=null;}
 }
 async function loadSavedContacts():Promise<Profile[]>{
  if(!supabase||!session)return [];
  const {data,error}=await supabase.rpc('list_saved_contacts');
  if(error){setError('Saved contacts could not be loaded: '+error.message);return [];}
  const people=(data||[]) as Profile[];
  setSavedContacts(people);
  void syncSavedContactsToAddressBook(people);
  return people;
 }
 async function ensureContactsSaved(contactUserIds:string[]):Promise<Profile[]>{
  if(!supabase||!session)return [];
  const ids=Array.from(new Set(contactUserIds.filter(id=>!!id&&id!==session.user.id)));
  if(!ids.length)return savedContacts;
  const knownIds=new Set(savedContacts.map(person=>person.id));
  const newIds=ids.filter(id=>!knownIds.has(id));
  if(!newIds.length)return savedContacts;
  const {error}=await supabase.from('saved_contacts').upsert(newIds.map(contact_user_id=>({owner_id:session.user.id,contact_user_id})),{onConflict:'owner_id,contact_user_id',ignoreDuplicates:true});
  if(error){setAnnouncement('A conversation contact could not be saved automatically. '+error.message);return savedContacts;}
  return await loadSavedContacts();
 }

function dismissContactPrompt(personId:string){
 const next={...dismissedContactPrompts,[personId]:true};setDismissedContactPrompts(next);
 try{localStorage.setItem('vicpro-dismissed-contact-prompts',JSON.stringify(next));}catch{}
}
function openSaveConversationContact(person:Profile){setContactToSave(person);setContactPhoneDraft(person.phone||'');}
async function saveConversationContact(withPhone:boolean){
 if(!supabase||!session||!contactToSave)return;
 const person=contactToSave,email=person.email?.trim().toLowerCase()||null,rawPhone=contactPhoneDraft.trim();
 const phone=withPhone?rawPhone.replace(/[\\s().-]/g,''):null;
 if(withPhone&&(!phone||!/^\\+[1-9]\\d{7,14}$/.test(phone))){speakStatus('Enter a valid international phone number, including its country code, or choose Save without phone number.');return;}
 setBusy(true);setError('');
 try{
  const {error:savedError}=await supabase.from('saved_contacts').upsert({owner_id:session.user.id,contact_user_id:person.id,include_phone:withPhone},{onConflict:'owner_id,contact_user_id'});
  if(savedError)throw savedError;
  if(email||phone){
   const {data:existing,error:lookupError}=await supabase.from('contact_entries').select('id').eq('owner_id',session.user.id).eq('linked_user_id',person.id).maybeSingle();
   if(lookupError)throw lookupError;
   const details={display_name:person.display_name||email||phone||'VicPro contact',email,phone,source:'manual',linked_user_id:person.id};
   if(existing){const {error:updateError}=await supabase.from('contact_entries').update(details).eq('id',existing.id).eq('owner_id',session.user.id);if(updateError)throw updateError;}
   else{const {error:entryError}=await supabase.from('contact_entries').insert({owner_id:session.user.id,...details});if(entryError)throw entryError;}
  }
  await loadSavedContacts();await loadAddressBookContacts();setContactToSave(null);dismissContactPrompt(person.id);
  const name=person.display_name||email||'Contact';
  setAnnouncement(name+' was added to your contacts.');speakStatus(name+' was added to your contacts'+(phone?' with the phone number.':' without a phone number.'));
 }catch(error:any){const message=error?.message||'The contact could not be saved.';setError('Could not save this contact: '+message);speakStatus(message);}
 finally{setBusy(false);}
}
async function loadAddressBookContacts(){if(!supabase||!session)return;const {data,error}=await supabase.from('contact_entries').select('id,display_name,email,phone,source,google_resource_name,linked_user_id,created_at').eq('owner_id',session.user.id).order('created_at',{ascending:false});if(error){setError('Your personal contact list could not be loaded: '+error.message);return;}setAddressBookContacts((data||[]) as AddressBookEntry[]);}
async function addAddressBookContact():Promise<boolean>{
 if(!supabase||!session)return false;
 const email=newContactEmail.trim().toLowerCase()||null;
 const phoneInput=newContactPhone.trim();
 const phone=phoneInput?phoneInput.replace(/[\s().-]/g,''):null;
 const displayName=newContactName.trim()||email||phone||'Contact';
 if(!email&&!phone){speakStatus('Enter an email address or phone number.');return false;}
 if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){speakStatus('Check the email address and try again.');return false;}
 if(phone&&!/^\+[1-9]\d{7,14}$/.test(phone)){speakStatus('Enter the phone number with its country calling code.');return false;}
 const duplicate=addressBookContacts.some(item=>(email&&item.email?.toLowerCase()===email)||(phone&&item.phone===phone));
 if(duplicate){speakStatus('That contact is already in your address book.');return false;}
 setBusy(true);setError('');
 try{
  let matched:Profile|undefined;const lookup=email||phone;
  if(lookup){const {data}=await supabase.rpc('find_vicpro_contact',{contact_value:lookup});matched=(data||[])[0] as Profile|undefined;}
  const {error}=await supabase.from('contact_entries').insert({owner_id:session.user.id,display_name:displayName,email,phone,source:'manual',linked_user_id:matched?.id||null});
  if(error)throw error;
  if(matched){const {error:savedError}=await supabase.from('saved_contacts').insert({owner_id:session.user.id,contact_user_id:matched.id});if(savedError&&savedError.code!=='23505')throw savedError;await loadSavedContacts();}
  setNewContactName('');setNewContactEmail('');setNewContactPhone('');
  await loadAddressBookContacts();
  speakStatus(matched?displayName+' was added to your address book and matched to a VicPro account.':displayName+' was saved to your address book. They can be messaged or called in VicPro after they create an account.');
  return true;
 }catch(e:any){const message=e.message||'Could not save this contact.';setError('Could not add contact: '+message);speakStatus('Could not add that contact.');return false;}
 finally{setBusy(false);}
}
async function saveAddressBookContactAndClose(){
 const hasDraft=!!(newContactName.trim()||newContactEmail.trim()||newContactPhone.trim());
 if(hasDraft){const saved=await addAddressBookContact();if(!saved)return;}
 setTab('home');setQuery('');setContacts([]);
 setAnnouncement('Your contact list is saved. Add Contact panel closed.');
 window.setTimeout(()=>document.getElementById('home-navigation')?.focus(),0);
}
async function removeAddressBookContact(entry:AddressBookEntry){if(!supabase||!session)return;const {error}=await supabase.from('contact_entries').delete().eq('id',entry.id).eq('owner_id',session.user.id);if(error){setError('Could not remove contact: '+error.message);return;}setAddressBookContacts(items=>items.filter(item=>item.id!==entry.id));speakStatus(entry.display_name+' was removed from your address book.');}
async function openAddressBookContact(entry:AddressBookEntry){if(!supabase)return;const value=entry.email||entry.phone;if(!value){speakStatus('This contact has no email address or phone number to search.');return;}setBusy(true);try{const {data,error}=await supabase.rpc('find_vicpro_contact',{contact_value:value});if(error)throw error;const found=(data||[])[0] as Profile|undefined;if(!found){speakStatus(entry.display_name+' is saved in your address book, but does not yet have a VicPro account. They must join VicPro Phone before you can message or call them here.');return;}await saveContact(found);await openChat(found);}catch(e:any){setError('Could not check this contact on VicPro: '+(e.message||''));}finally{setBusy(false);}}
async function connectGoogleContacts(){if(!supabase||!session)return;setBusy(true);setError('');try{const {data,error}=await supabase.auth.linkIdentity({provider:'google',options:{scopes:'https://www.googleapis.com/auth/contacts.readonly',redirectTo:getAuthRedirectUrl(),skipBrowserRedirect:true,queryParams:{access_type:'offline',prompt:'consent'}}});if(error)throw error;if(!data.url)throw new Error('Google did not return a permission page. Check that Google sign-in is enabled.');localStorage.setItem('vicpro-google-import-pending',session.user.id);if(window.vicpro?.platform){if(!window.vicpro.openExternalAuth)throw new Error('The secure browser sign-in helper is missing. Update VicPro Phone.');await window.vicpro.openExternalAuth(data.url);}else{window.location.assign(data.url);}}catch(e:any){localStorage.removeItem('vicpro-google-import-pending');const raw=e.message||'';const message=/provider.*(not enabled|disabled)|unsupported provider/i.test(raw)?'Google is not configured in the VicPro service yet. The owner must add Google OAuth credentials first.':/manual.*link|identity.*(disabled|not enabled)|link.*(disabled|not enabled)/i.test(raw)?'Google Contacts import needs Manual Identity Linking enabled in Supabase Authentication settings. The owner must also configure the Google provider.':raw||'Could not connect Google Contacts.';setError(message);speakStatus(message);}finally{setBusy(false);}}
async function importGoogleContactsFromSession(currentSession:any){if(!supabase||!currentSession?.user?.id||googleImportRunningRef.current)return;const pending=localStorage.getItem('vicpro-google-import-pending');if(pending!==currentSession.user.id)return;const providerToken=currentSession.provider_token as string|undefined;if(!providerToken){localStorage.removeItem('vicpro-google-import-pending');setError('Google sign-in completed, but Google did not return a Contacts access token. Reconnect Google Contacts and approve the read-only contacts permission.');return;}googleImportRunningRef.current=true;setBusy(true);try{let pageToken:string|undefined,total=0,pages=0;do{const endpoint=new URL('https://people.googleapis.com/v1/people/me/connections');endpoint.searchParams.set('personFields','names,emailAddresses,phoneNumbers');endpoint.searchParams.set('pageSize','1000');endpoint.searchParams.set('sortOrder','LAST_MODIFIED_DESCENDING');if(pageToken)endpoint.searchParams.set('pageToken',pageToken);const response=await fetch(endpoint.toString(),{headers:{Authorization:'Bearer '+providerToken}});const payload=await response.json().catch(()=>({}));if(!response.ok){const detail=payload?.error?.message||'Google Contacts could not be read.';throw new Error(response.status===403?'Google refused access. Confirm that the People API is enabled and the read-only contacts permission was approved. '+detail:response.status===401?'Google access expired. Connect Google Contacts again and approve the permission. '+detail:detail);}const people=Array.isArray(payload.connections)?payload.connections:[];const rows=people.map((person:any)=>{const email=person.emailAddresses?.find((item:any)=>item.value)?.value?.trim().toLowerCase()||null;const phone=person.phoneNumbers?.find((item:any)=>item.value)?.value?.trim()||null;const name=person.names?.find((item:any)=>item.displayName)?.displayName?.trim()||email||phone||'Google contact';if(!person.resourceName||(!email&&!phone))return null;return {owner_id:currentSession.user.id,display_name:name,email,phone,source:'google',google_resource_name:person.resourceName};}).filter(Boolean);if(rows.length){const {error}=await supabase.from('contact_entries').upsert(rows,{onConflict:'owner_id,google_resource_name',ignoreDuplicates:true});if(error)throw error;total+=rows.length;}pageToken=payload.nextPageToken||undefined;pages++;}while(pageToken&&pages<20);localStorage.removeItem('vicpro-google-import-pending');await loadAddressBookContacts();speakStatus('Google Contacts import finished. Found '+total+' contacts with an email address or phone number. Existing entries were not duplicated.');}catch(e:any){localStorage.removeItem('vicpro-google-import-pending');const message='Google Contacts import failed: '+(e.message||'Please reconnect Google Contacts and try again.');setError(message);speakStatus(message);}finally{googleImportRunningRef.current=false;setBusy(false);}}

 async function saveContact(contact:Profile){if(!supabase||!session)return;const {error}=await supabase.from('saved_contacts').insert({owner_id:session.user.id,contact_user_id:contact.id});if(error&&error.code!=='23505'){setError('Could not save contact: '+error.message);speakStatus('Could not save that contact.');return;}await loadSavedContacts();speakStatus(contact.display_name+' was saved to your contacts.');}
 async function removeSavedContact(contact:Profile){if(!supabase||!session)return;const {error}=await supabase.from('saved_contacts').delete().eq('owner_id',session.user.id).eq('contact_user_id',contact.id);if(error){setError('Could not remove contact: '+error.message);return;}setSavedContacts(items=>items.filter(item=>item.id!==contact.id));speakStatus(contact.display_name+' was removed from saved contacts.');}
 async function enableSystemNotifications(){if(window.vicpro?.platform&&window.vicpro.showSystemNotification){setNotificationsEnabled(true);localStorage.setItem('vicpro-notifications-enabled','true');speakStatus('Windows desktop and taskbar notifications are enabled for VicPro Phone. Keep the app running in the notification area to receive alerts when the window is closed.');return;}if(!('Notification' in window)){speakStatus('This browser or app does not support system notifications.');return;}try{const permission=Notification.permission==='granted'?'granted':await Notification.requestPermission();const enabled=permission==='granted';setNotificationsEnabled(enabled);localStorage.setItem('vicpro-notifications-enabled',String(enabled));speakStatus(enabled?'VicPro Phone notifications are enabled.':'Notification permission was not granted. You can change it in Windows or browser settings.');}catch(e:any){setError('Could not enable notifications: '+(e.message||''));}}
 function showSystemNotification(title:string,body:string,conversationId?:string){if(notificationsMutedRef.current||!notificationsEnabled)return;if(window.vicpro?.platform&&window.vicpro.showSystemNotification){void window.vicpro.showSystemNotification(title,body).then(shown=>{if(!shown)setAnnouncement('Windows could not display this desktop notification. Check Windows Settings → System → Notifications.');}).catch(error=>console.warn('Windows desktop notification could not be shown.',error));return;}if(!('Notification' in window)||Notification.permission!=='granted')return;try{const notification=new Notification(title,{body,tag:'vicpro-'+title.toLowerCase().replace(/[^a-z0-9]+/g,'-')});notification.onclick=()=>{window.vicpro?.showMainWindow?.();window.focus();if(conversationId){const destination=chats.find(item=>item.id===conversationId);if(destination){setActive(destination);setTab('chats');setInboxView('all');void loadMessages(destination);void markConversationRead(destination.id);}}notification.close();};}catch(e){console.warn('System notification could not be shown.',e);}}
 async function playMessageSound(kind:'sent'|'received'){if(notificationsMutedRef.current)return;const choice=kind==='sent'?sentSound:receivedSound;if(choice==='none')return;if(choice==='custom'){try{const saved=await readLocalSound(kind);if(saved){const objectUrl=URL.createObjectURL(saved.blob);const audio=new Audio(objectUrl);audio.volume=0.8;audio.onended=()=>URL.revokeObjectURL(objectUrl);void audio.play().catch(()=>URL.revokeObjectURL(objectUrl));}else scheduleMessageTone(kind==='sent'?'sent':'received');}catch{scheduleMessageTone(kind==='sent'?'sent':'received');}}else scheduleMessageTone(choice);}
 function scheduleMessageTone(choice:string){try{const ctx=new AudioContext();scheduleBuiltInSound(ctx,choice);window.setTimeout(()=>void ctx.close().catch(()=>{}),1400);}catch{}}
async function scheduleGroupPostTone(){if(groupSound==='none'||notificationsMutedRef.current)return;try{if(groupSound==='custom'){const saved=await readLocalSound('group');if(saved){const url=URL.createObjectURL(saved.blob),audio=new Audio(url);audio.volume=.85;audio.onended=()=>URL.revokeObjectURL(url);void audio.play().catch(()=>URL.revokeObjectURL(url));return;}}const ctx=new AudioContext();await ctx.resume();scheduleBuiltInSound(ctx,groupSound==='custom'?'bell':groupSound);window.setTimeout(()=>void ctx.close().catch(()=>{}),1600);}catch{}}
 async function saveCustomSound(kind:LocalSoundKind,file?:File){
 if(!file)return;
 if(!file.type.startsWith('audio/')){setError('Choose an audio file.');return;}
 if(file.size>8*1024*1024){setError('Choose an audio file smaller than 8 MB.');return;}
 try{
  await storeLocalSound(kind,file);
  if(kind==='call'){setCustomCallName(file.name);setCallSound('custom');localStorage.setItem('vicpro-call-sound','custom');}
  else if(kind==='outgoing'){setCustomOutgoingName(file.name);setOutgoingSound('custom');localStorage.setItem('vicpro-outgoing-sound','custom');}
  else if(kind==='sent'){setCustomSentName(file.name);setSentSound('custom');localStorage.setItem('vicpro-sent-sound','custom');}
  else if(kind==='group'){setCustomGroupName(file.name);setGroupSound('custom');localStorage.setItem('vicpro-group-sound','custom');}
  else{setCustomReceivedName(file.name);setReceivedSound('custom');localStorage.setItem('vicpro-received-sound','custom');}
  const label=kind==='call'?'incoming call':kind==='outgoing'?'outgoing call ringback':kind==='sent'?'sent-message':kind==='group'?'group notification':'received-message';
  speakStatus(file.name+' was saved as your '+label+' sound.');
 }catch(e:any){setError('Could not save that audio file: '+(e.message||''));}
}
async function removeCustomSound(kind:LocalSoundKind){
 try{
  await deleteLocalSound(kind);
  if(previewingSound===kind)stopSoundPreview(false);
  const defaults:Record<LocalSoundKind,string>={call:'sunrise',outgoing:'ringback',sent:'sent',received:'received',group:'bell'};
  const fallback=defaults[kind];
  if(kind==='call'){stopRingtone();setCustomCallName('');setCallSound(fallback);localStorage.setItem('vicpro-call-sound',fallback);}
  else if(kind==='outgoing'){stopOutgoingRingback();setCustomOutgoingName('');setOutgoingSound(fallback);localStorage.setItem('vicpro-outgoing-sound',fallback);}
  else if(kind==='sent'){setCustomSentName('');setSentSound(fallback);localStorage.setItem('vicpro-sent-sound',fallback);}
  else if(kind==='group'){setCustomGroupName('');setGroupSound(fallback);localStorage.setItem('vicpro-group-sound',fallback);}
  else{setCustomReceivedName('');setReceivedSound(fallback);localStorage.setItem('vicpro-received-sound',fallback);}
  const label=kind==='call'?'call ringtone':kind==='outgoing'?'outgoing ringback':kind==='sent'?'sent-message sound':kind==='group'?'group notification sound':'received-message sound';
  speakStatus('Uploaded '+label+' removed. The built-in sound is selected.');
 }catch(error:any){setError('Could not remove the uploaded sound: '+(error?.message||'Please try again.'));}
}
function stopSoundPreview(announce=true){
  if(previewTimeoutRef.current!==null){window.clearTimeout(previewTimeoutRef.current);previewTimeoutRef.current=null;}
  const audio=previewAudioRef.current;previewAudioRef.current=null;
  if(audio){audio.pause();audio.currentTime=0;audio.removeAttribute('src');audio.load();}
  if(previewObjectUrlRef.current){URL.revokeObjectURL(previewObjectUrlRef.current);previewObjectUrlRef.current=null;}
  const context=previewContextRef.current;previewContextRef.current=null;
  if(context&&context.state!=='closed')void context.close().catch(()=>{});
  setPreviewingSound(null);
  if(announce)speakStatus('Sound preview stopped.');
}
async function previewSound(kind:LocalSoundKind){
 stopSoundPreview(false);
 const choice=kind==='call'?callSound:kind==='outgoing'?outgoingSound:kind==='sent'?sentSound:kind==='group'?groupSound:receivedSound;
 if(choice==='none'){speakStatus(kind==='call'?'Incoming call ringtone is set to silent.':kind==='outgoing'?'Outgoing call ringback is set to silent.':'This message sound is set to silent.');return;}
 try{
  if(choice==='custom'){
   const saved=await readLocalSound(kind);
   if(!saved)throw new Error('The selected custom sound could not be found on this device.');
   const url=URL.createObjectURL(saved.blob),audio=new Audio(url);
   audio.volume=.85;previewAudioRef.current=audio;previewObjectUrlRef.current=url;
   audio.onended=()=>stopSoundPreview(false);
   setPreviewingSound(kind);await audio.play();
   const label=kind==='call'?'incoming call ringtone':kind==='outgoing'?'outgoing call ringback':kind==='sent'?'sent-message':kind==='group'?'group notification':'received-message';
   speakStatus('Playing '+label+' preview. Choose Stop sound preview to stop it.');return;
  }
  const context=new AudioContext();previewContextRef.current=context;await context.resume();
  const duration=kind==='call'?scheduleCallSong(context,choice):kind==='outgoing'?scheduleOutgoingRingbackTone(context,0,choice):(scheduleBuiltInSound(context,choice),1450);
  setPreviewingSound(kind);
  previewTimeoutRef.current=window.setTimeout(()=>stopSoundPreview(false),Math.max(500,duration+250));
  const label=kind==='call'?'incoming call ringtone':kind==='outgoing'?'outgoing call ringback':kind==='sent'?'sent-message':kind==='group'?'group notification':'received-message';
  speakStatus('Playing '+label+' preview. Choose Stop sound preview to stop it.');
 }catch(error:any){
  stopSoundPreview(false);
  const message=error?.message||'The selected sound could not be played.';
  setError(message);speakStatus(message);
 }
}
 function stopRingtone(){ringtoneGenerationRef.current++;if(ringtoneIntervalRef.current!==null){window.clearInterval(ringtoneIntervalRef.current);ringtoneIntervalRef.current=null;}if(ringtoneAudioRef.current){void ringtoneAudioRef.current.close().catch(()=>{});ringtoneAudioRef.current=null;}if(customRingtoneAudioRef.current){const previousUrl=customRingtoneAudioRef.current.src;customRingtoneAudioRef.current.pause();customRingtoneAudioRef.current.currentTime=0;customRingtoneAudioRef.current=null;if(previousUrl.startsWith('blob:'))URL.revokeObjectURL(previousUrl);}}
function stopOutgoingRingback(){
 outgoingToneGenerationRef.current++;
 if(outgoingToneIntervalRef.current!==null){window.clearInterval(outgoingToneIntervalRef.current);outgoingToneIntervalRef.current=null;}
 if(outgoingToneContextRef.current){void outgoingToneContextRef.current.close().catch(()=>{});outgoingToneContextRef.current=null;}
 if(outgoingToneAudioRef.current){const audio=outgoingToneAudioRef.current,url=audio.src;audio.pause();audio.currentTime=0;audio.removeAttribute('src');audio.load();outgoingToneAudioRef.current=null;if(url.startsWith('blob:'))URL.revokeObjectURL(url);}
}
async function startOutgoingRingback(){
 stopOutgoingRingback();const generation=outgoingToneGenerationRef.current;
 if(notificationsMutedRef.current||outgoingSound==='none')return;
 if(outgoingSound==='custom'){
  try{const saved=await readLocalSound('outgoing');if(!saved||generation!==outgoingToneGenerationRef.current)return;const url=URL.createObjectURL(saved.blob),audio=new Audio(url);audio.loop=true;audio.volume=.85;outgoingToneAudioRef.current=audio;await audio.play();}
  catch{setAnnouncement('Outgoing call started. Allow sound playback to hear the ringing tone.');}return;
 }
 try{const context=new AudioContext();outgoingToneContextRef.current=context;const ring=()=>{if(context.state==='closed'||generation!==outgoingToneGenerationRef.current)return;void context.resume();scheduleOutgoingRingbackTone(context,0,outgoingSound);};await context.resume();ring();outgoingToneIntervalRef.current=window.setInterval(ring,4000);}
 catch{setAnnouncement('Outgoing call started. The ringing sound could not play on this device.');}
}
async function playOfflineCallTone(contactName:string){
 stopOutgoingRingback();
 const announce=()=>speakStatus('The person you\'re trying to reach, '+contactName+', is currently unavailable. Please try again later.');
 if(notificationsMutedRef.current||outgoingSound==='none'){window.setTimeout(announce,100);return;}
 if(outgoingSound==='custom'){
  try{const saved=await readLocalSound('outgoing');if(saved){const url=URL.createObjectURL(saved.blob),audio=new Audio(url);audio.volume=.85;outgoingToneAudioRef.current=audio;audio.onended=()=>{URL.revokeObjectURL(url);outgoingToneAudioRef.current=null;announce();};await audio.play();return;}}catch{}
 }
 try{const context=new AudioContext();await context.resume();scheduleOutgoingRingbackTone(context,0,outgoingSound);window.setTimeout(()=>{void context.close().catch(()=>{});announce();},1450);}catch{announce();}
}
 function startRingtone(){stopRingtone();const generation=ringtoneGenerationRef.current;if(notificationsMutedRef.current||callSound==='none')return;if(callSound==='custom'){void readLocalSound('call').then(saved=>{if(!saved||generation!==ringtoneGenerationRef.current)return;const url=URL.createObjectURL(saved.blob);const audio=new Audio(url);audio.loop=true;customRingtoneAudioRef.current=audio;audio.onended=()=>URL.revokeObjectURL(url);void audio.play().catch(()=>{setAnnouncement('Incoming call alert received. Allow sound playback in Windows or browser settings.');});}).catch(()=>setAnnouncement('The saved custom ringtone could not be loaded.'));return;}try{const ctx=new AudioContext();ringtoneAudioRef.current=ctx;const ring=()=>{if(ctx.state==='closed'||generation!==ringtoneGenerationRef.current)return;void ctx.resume();scheduleCallSong(ctx,callSound);};void ctx.resume();ring();ringtoneIntervalRef.current=window.setInterval(ring,Math.max(1200,callSongDurationMs(callSound)));}catch{setAnnouncement('Incoming call alert received, but the ringtone could not play.');}}
 async function startScreenShare(){if(!call||call!=='video'){speakStatus('Start a video call before sharing your screen.');return;}const sender=pc.current?.getSenders().find(item=>item.track?.kind==='video');if(!sender){speakStatus('The video connection is not ready for screen sharing.');return;}if(!navigator.mediaDevices?.getDisplayMedia){speakStatus('Screen sharing is not supported by this device or browser.');return;}try{const stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:15},audio:false});const track=stream.getVideoTracks()[0];if(!track){stream.getTracks().forEach(t=>t.stop());return;}await sender.replaceTrack(track);screenSenderRef.current=sender;screenStreamRef.current=stream;track.onended=()=>{void stopScreenShare();};setScreenSharing(true);speakStatus('Screen sharing has started.');}catch(e:any){if(e?.name==='NotAllowedError'){speakStatus('Screen sharing was cancelled or permission was denied.');return;}setError('Could not share your screen: '+(e.message||''));speakStatus('Could not start screen sharing.');}}
 async function stopScreenShare(){const stream=screenStreamRef.current;const sender=screenSenderRef.current;screenStreamRef.current=null;screenSenderRef.current=null;if(stream)stream.getTracks().forEach(t=>t.stop());const camera=localStream.current?.getVideoTracks()[0];if(sender&&pc.current){try{await sender.replaceTrack(camera||null);}catch(e){setError('Could not restore the camera after screen sharing.');}}setScreenSharing(false);speakStatus('Screen sharing stopped.');}
 function speakStatus(message:string,onComplete?:()=>void){
 setAnnouncement(message);
 const complete=()=>{if(onComplete){const callback=onComplete;onComplete=undefined;callback();}};
 if(!spokenFeedback||typeof window==='undefined'||!('speechSynthesis' in window)){complete();return;}
 const callAvailabilityOnly=/\b(?:is|are)\s+(?:currently\s+)?(?:online|offline|unavailable|reachable)\b/i.test(message);
 if(!callAvailabilityOnly){complete();return;}
 try{
  window.speechSynthesis.cancel();
  const utterance=new SpeechSynthesisUtterance(message);
  const voices=window.speechSynthesis.getVoices();speechVoicesRef.current=voices;
  const preferred=voices.find(v=>selectedSystemVoice===v.name+'::'+v.lang);
  const target=(assistantSpeechLanguage[language]||'en-KE').split('-')[0].toLowerCase();
  const matching=voices.filter(v=>v.lang.toLowerCase().startsWith(target));
  const feminine=/female|zira|jenny|aria|sonia|samantha|ava|serena|karen|susan|hazel|libby|victoria|heera|priya|moira|fiona|nicky/i;
  const eastAfrican=voices.filter(v=>/^en-(ke|tz|ug)/i.test(v.lang)||/kenya|east africa/i.test(v.name));
  const nonGoogle=voices.filter(v=>!/^google/i.test(v.name));
  const naturalNonGoogle=nonGoogle.filter(v=>/microsoft.*(natural|neural)|natural.*microsoft/i.test(v.name));
  const voice=(preferred&&!/^google/i.test(preferred.name)?preferred:null)||naturalNonGoogle.find(v=>feminine.test(v.name)&&v.lang.toLowerCase().startsWith(target))||eastAfrican.find(v=>feminine.test(v.name)&&!/^google/i.test(v.name))||matching.find(v=>feminine.test(v.name)&&!/^google/i.test(v.name))||matching.find(v=>!/^google/i.test(v.name))||nonGoogle.find(v=>/^en/i.test(v.lang))||nonGoogle[0]||voices[0];
  if(voice){utterance.voice=voice;utterance.lang=voice.lang;}else utterance.lang=assistantSpeechLanguage[language]||'en-KE';
  utterance.rate=.91;utterance.pitch=1.08;utterance.volume=1;
  utterance.onend=complete;utterance.onerror=complete;
  window.speechSynthesis.speak(utterance);
 }catch{setAnnouncement(message);complete();}
}
 
 
 function toggleMicrophone(){const track=localStream.current?.getAudioTracks()[0];if(!track){speakStatus('There is no active microphone call.');return;}track.enabled=!track.enabled;speakStatus(track.enabled?'Microphone on':'Microphone muted');}
 function toggleCamera(){if(!call||call!=='video'){speakStatus('Start a video call first. Press V twice quickly from an open conversation. The camera can then be turned off and on with C.');return;}const track=localStream.current?.getVideoTracks()[0];if(!track){speakStatus('The video camera is not available in this call. Check camera permission in Windows settings.');return;}track.enabled=!track.enabled;speakStatus(track.enabled?'Camera on':'Camera off');}
 function simulateIncomingTest(){if(incoming||call)return;setIncoming({test:true,kind:'voice',from:'local-test',conversation_id:'local-test',call_id:crypto.randomUUID()});startRingtone();speakStatus('Incoming test call. Answer or decline to test the ringtone and call controls. This is a local simulation.');}
 async function startVoiceRecording(){
 if(!active||!supabase)return;
 if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){
  setError('Voice messages are not supported by this browser. Use a current version of Chrome or Opera.');
  return;
 }
 try{
  const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
  const supportedMimeTypes=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4','audio/webm','audio/ogg'];
  const preferredMimeType=supportedMimeTypes.find(type=>MediaRecorder.isTypeSupported(type));
  const recorder=preferredMimeType?new MediaRecorder(stream,{mimeType:preferredMimeType}):new MediaRecorder(stream);
  voiceRecorderStreamRef.current=stream;voiceChunksRef.current=[];voiceCancelledRef.current=false;voiceRecorderRef.current=recorder;
  recorder.ondataavailable=event=>{if(event.data?.size)voiceChunksRef.current.push(event.data);};
  recorder.onerror=()=>setError('The voice recording stopped unexpectedly. Please record the message again.');
  recorder.onstop=()=>{
   stream.getTracks().forEach(track=>track.stop());
   voiceRecorderStreamRef.current=null;voiceRecorderRef.current=null;setIsRecording(false);setIsVoicePaused(false);
   if(voiceCancelledRef.current){voiceChunksRef.current=[];speakStatus('Voice recording cancelled.');return;}
   const chunks=voiceChunksRef.current;voiceChunksRef.current=[];
   const reportedType=(recorder.mimeType||chunks.find(chunk=>chunk.type)?.type||preferredMimeType||'audio/webm').split(';')[0].trim().toLowerCase();
   const actualMimeType=reportedType.startsWith('audio/')?reportedType:'audio/webm';
   const extension=actualMimeType==='audio/ogg'?'ogg':actualMimeType==='audio/mp4'||actualMimeType==='audio/aac'?'m4a':actualMimeType==='audio/mpeg'?'mp3':actualMimeType==='audio/wav'?'wav':'webm';
   const blob=new Blob(chunks,{type:actualMimeType});
   if(!blob.size){setError('No voice audio was recorded. Check the microphone and try again.');return;}
   const voiceFile=new File([blob],'VicPro-voice-message-'+Date.now()+'.'+extension,{type:actualMimeType});
   const previewUrl=URL.createObjectURL(voiceFile);
   setVoiceDraft({file:voiceFile,url:previewUrl});setVoiceDraftViewOnce(false);setVoicePlaybackRate(1);
   speakStatus('Voice recording is ready. Play it back here, adjust the speed, choose View once if needed, and send when ready.');
  };
  recorder.start(250);setIsRecording(true);setIsVoicePaused(false);speakStatus('Voice recording started. You can pause, resume, or stop to preview your message.');
 }catch(error:any){
  const message=/NotAllowed|Permission|denied/i.test(error?.name||'')?'Microphone permission was denied. Allow microphone access in your browser settings.':'Could not start voice recording: '+(error?.message||'Check your microphone and try again.');
  setError(message);speakStatus(message);
 }
}
function stopVoiceRecording(cancel=false){
 if(!voiceRecorderRef.current)return;
 voiceCancelledRef.current=cancel;
 if(voiceRecorderRef.current.state!=='inactive')voiceRecorderRef.current.stop();
}
function chooseAttachment(accept:string){setShowAttachMenu(false);if(fileInputRef.current){fileInputRef.current.accept=accept;fileInputRef.current.value='';fileInputRef.current.click();}}
 function appendEmoji(emoji:string){setDraft(old=>old+emoji);setShowEmojiPicker(false);setAnnouncement('Emoji inserted. Continue typing your message.');window.setTimeout(()=>messageInputRef.current?.focus(),0);}
 async function sendSharedContact(){if(!supabase||!active||!shareContactName.trim()||!shareContactDetails.trim())return;const body='Contact card\nName: '+shareContactName.trim()+'\nContact details: '+shareContactDetails.trim();try{if(!(await moderateMessageForSending(body)))return;const {error}=await supabase.from('messages').insert({conversation_id:active.id,sender_id:session.user.id,body,...getDisappearingMessagePayload()});if(error)throw error;setShowShareContact(false);setShareContactName('');setShareContactDetails('');await loadMessages(active);setAnnouncement('Contact card sent.');}catch(error:any){setError(error?.message||'The contact card could not be sent.');}}
 async function openStartNewChat(){openPanel('newchat');setActive(null);setQuery('');setContacts([]);window.setTimeout(()=>document.getElementById('new-chat-search')?.focus(),80);}
function chooseNewChatSuggestion(index:number){const item=newChatSuggestions[index];if(!item)return;setActiveSuggestionIndex(-1);setContacts([]);if(item.kind==='address')void openAddressBookContact(item.entry);else void openChat(item.person);}
function searchNewChat(){
 if(activeSuggestionIndex>=0&&newChatSuggestions[activeSuggestionIndex]){chooseNewChatSuggestion(activeSuggestionIndex);return;}
 if(newChatSuggestions.length===1){chooseNewChatSuggestion(0);return;}
 const term=query.trim().toLowerCase();
 if(!term){speakStatus('Enter a saved contact name, email address, phone number or VicPro ID.');return;}
 const savedMatches=savedContacts.filter(person=>[person.display_name,person.email||'',person.phone||'',person.vicpro_id||''].some(value=>value.toLowerCase().includes(term)));
 const addressMatches=addressBookContacts.filter(entry=>[entry.display_name,entry.email||'',entry.phone||''].some(value=>value.toLowerCase().includes(term))&&!savedMatches.some(person=>person.id===entry.linked_user_id));
 if(savedMatches.length+addressMatches.length===1){if(savedMatches.length)void openChat(savedMatches[0]);else void openAddressBookContact(addressMatches[0]);return;}
 if(savedMatches.length+addressMatches.length>1){setContacts([]);speakStatus((savedMatches.length+addressMatches.length)+' saved contacts match. Choose the correct person from the results.');return;}
 void findContacts();
}
function openContactSearchFromShortcut(){setTab('newchat');setActive(null);setQuery('');setContacts([]);window.setTimeout(()=>document.getElementById('new-chat-search')?.focus(),80);}
 
 useEffect(()=>{
  if(!active||!supabase)return;
  void loadMessages(active);
  const messagesChannel=supabase.channel('messages:'+active.id)
   .on('postgres_changes',{event:'INSERT',schema:'public',table:'messages',filter:'conversation_id=eq.'+active.id},p=>{
    const received=p.new as Msg;
    setMessages(old=>old.some(m=>m.id===received.id)?old:[...old,received]);
    if(received.sender_id!==session?.user?.id){
     if(!notificationMutes[active.id]){
      if(received.message_type==='post'&&active.is_group){
       setAnnouncement('New group post in '+active.title+'.');
       if(groupPostSoundEnabled&&!notificationsMutedRef.current)scheduleGroupPostTone();
      }else{
       setAnnouncement('New message from '+(active?.title||'your contact')+': '+received.body);
       void playMessageSound('received');
      }
     }
     void markConversationRead(active.id);
    }
   })
   .on('postgres_changes',{event:'DELETE',schema:'public',table:'messages',filter:'conversation_id=eq.'+active.id},p=>{
    const removedId=(p.old as any)?.id;
    if(removedId)setMessages(old=>old.filter(m=>m.id!==removedId));
   })
   .subscribe();
  const attachmentsChannel=supabase.channel('message-attachments:'+active.id)
   .on('postgres_changes',{event:'INSERT',schema:'public',table:'message_attachments',filter:'conversation_id=eq.'+active.id},()=>{
    void loadMessages(active);
   }).subscribe();
const receiptChannel=supabase.channel('message-receipts:'+active.id)
   .on('postgres_changes',{event:'*',schema:'public',table:'message_receipts',filter:'conversation_id=eq.'+active.id},()=>{void loadMessages(active);})
   .subscribe();
  const reactionChannel=supabase.channel('message-reactions:'+active.id)
   .on('postgres_changes',{event:'*',schema:'public',table:'message_reactions',filter:'conversation_id=eq.'+active.id},()=>{void loadMessages(active);})
   .subscribe();
    return()=>{
   void supabase.removeChannel(messagesChannel);
   void supabase.removeChannel(attachmentsChannel);
   void supabase.removeChannel(receiptChannel);
   void supabase.removeChannel(reactionChannel);
  };
 },[active?.id,notificationMutes,groupPostSoundEnabled]);
 async function moderateMessageForSending(messageText:string):Promise<boolean>{
  if(!supabase||!session?.user?.id)throw new Error('Sign in to VicPro Phone before sending a message.');
  const {data,error:invokeError}=await supabase.functions.invoke('vicpro-moderation',{body:{action:'moderate',text:messageText||'Shared attachment'}});
  let result:any=data;
  if(invokeError){try{result=await (invokeError as any)?.context?.json?.()||result;}catch{}}
  if(result?.suspended===true){
   const notice={...result.suspension,appealToken:result.appealToken||null,appealStatus:result.appealStatus||'not_submitted',appealMessage:''};
   localStorage.setItem('vicpro-suspension-notice',JSON.stringify(notice));
   await logout();setActiveSuspension(notice);setSuspensionCheckComplete(true);
   setAnnouncement(result.error||'Your VicPro account has been suspended for 24 hours. You may submit an appeal.');
   return false;
  }
  if(invokeError||result?.allowed!==true)throw new Error(result?.error||invokeError?.message||'VicPro could not approve this message. Please try again.');
  return true;
 }
 async function submitSuspensionAppeal(){
  if(!activeSuspension?.appealToken||suspensionAppealDraft.trim().length<10||suspensionAppealBusy)return;
  setSuspensionAppealBusy(true);setAnnouncement('Sending your appeal to the VicPro Super Admin team.');
  try{
   const {data,error:invokeError}=await supabase!.functions.invoke('vicpro-moderation',{body:{action:'submit-appeal',appeal_token:activeSuspension.appealToken,appeal_text:suspensionAppealDraft.trim()}});
   if(invokeError||!data?.saved)throw new Error(data?.error||invokeError?.message||'Your appeal could not be submitted.');
   const next={...activeSuspension,appealToken:null,appealStatus:'pending',appealMessage:data.message||'Your appeal has been received and is waiting for review.'};
   localStorage.setItem('vicpro-suspension-notice',JSON.stringify(next));setActiveSuspension(next);setSuspensionAppealDraft('');setAnnouncement(next.appealMessage);
  }catch(error:any){setAnnouncement(error?.message||'Your appeal could not be submitted. Please try again.');}
  finally{setSuspensionAppealBusy(false);}
 }
 function returnToSuspendedSignIn(){localStorage.removeItem('vicpro-suspension-notice');setActiveSuspension(null);setSuspensionAppealDraft('');setError('');setAuthNotice('Enter your VicPro account details. If the suspension is still active, the notice and appeal options will appear again.');}
 async function send(fileOverride?:File,bodyOverride?:string,viewOnce=false){
 if(sending||!supabase||!active||(!draft.trim()&&!attachmentFile&&!fileOverride&&!bodyOverride))return;
 const file=fileOverride??attachmentFile;
 const sendingVoiceDraft=Boolean(fileOverride&&voiceDraft?.file===fileOverride);
 if(file&&platformConfig?.feature_flags?.attachments===false){const message='File attachments are temporarily disabled by the VicPro administrator.';setError(message);speakStatus(message);return;}
 if(file&&file.size>MAX_ATTACHMENT_BYTES){
  const message='This file is '+(file.size/1024/1024).toFixed(1)+' MB. VicPro Phone supports files up to 50 MB on the current Free plan. Please compress the file or choose a smaller one.';
  setError(message);speakStatus(message);return;
 }
 const originalDraft=draft;
 const body=bodyOverride||originalDraft.trim()||(file?'📎 '+file.name:'');
 setSending(true);setUploadProgress(0);setError('');
 let messageId:string|undefined;
 let objectPath:string|undefined;
 let messageCommitted=false;
 let createdMessage:Msg|undefined;
 let fallbackAttachment:Attachment|undefined;
 try{
  // Keep the message draft until the server-side safety check approves it.
  // Any moderation/network error is now caught and announced to the user.
  if(!(await moderateMessageForSending(body)))return;
  setDraft('');
  const messageType=groupPostMode&&active.is_group?'post':replyTo?.message_type==='post'?'comment':'message';
  const {data:message,error:messageError}=await supabase.from('messages').insert({conversation_id:active.id,sender_id:session.user.id,body,message_type:messageType,...getDisappearingMessagePayload(),...(replyTo?{reply_to_message_id:replyTo.id}:{})}).select().single();
  if(messageError||!message)throw new Error('The message could not be created: '+(messageError?.message||'No message record was returned.'));
  messageId=message.id;
  createdMessage=message as Msg;
  if(!file)messageCommitted=true;
  {
   const {data:members,error:membersError}=await supabase.from('conversation_members').select('user_id').eq('conversation_id',active.id).neq('user_id',session.user.id);
   if(!membersError&&members?.length){
    const receipts=members.map(member=>({message_id:message.id,conversation_id:active.id,recipient_id:member.user_id}));
    const {error:receiptCreateError}=await supabase.from('message_receipts').insert(receipts);
    if(receiptCreateError)setAnnouncement('Message sent, but delivery receipts could not be created for every group member.');
   }
  }
  if(file){
   const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,'_').slice(-100)||'attachment';
   objectPath=active.id+'/'+message.id+'/'+crypto.randomUUID()+'-'+safeName;
   const contentType=attachmentMimeType(file);
   if(file.size>RESUMABLE_UPLOAD_THRESHOLD){
    const {data:{session:currentSession},error:sessionError}=await supabase.auth.getSession();
    if(sessionError||!currentSession?.access_token)throw new Error('Your VicPro sign-in session has expired. Sign in again, then retry the attachment.');
    const projectRef=new URL(url!).hostname.split('.')[0];
    let lastAnnounced=-10;
    await new Promise<void>((resolve,reject)=>{
     const upload=new tus.Upload(file,{
      endpoint:'https://'+projectRef+'.storage.supabase.co/storage/v1/upload/resumable',
      retryDelays:[0,3000,5000,10000,20000],
      headers:{authorization:'Bearer '+currentSession.access_token,apikey:key!},
      uploadDataDuringCreation:true,
      removeFingerprintOnSuccess:true,
      metadata:{bucketName:'message-attachments',objectName:objectPath!,contentType,cacheControl:'3600'},
      chunkSize:6*1024*1024,
      onError:error=>reject(error),
      onProgress:(bytesUploaded,bytesTotal)=>{
       const percent=Math.min(100,Math.floor(bytesUploaded/bytesTotal*100));
       setUploadProgress(percent);
       if(percent===100||percent-lastAnnounced>=10){
        lastAnnounced=Math.floor(percent/10)*10;
        setAnnouncement('Uploading '+file.name+': '+percent+' percent.');
       }
      },
      onSuccess:()=>resolve()
     });
     void upload.findPreviousUploads().then(previous=>{
      if(previous.length)upload.resumeFromPreviousUpload(previous[0]);
      upload.start();
     }).catch(reject);
    });
   }else{
    setUploadProgress(10);
    const {error:uploadError}=await supabase.storage.from('message-attachments').upload(objectPath,file,{contentType,upsert:false});
    if(uploadError)throw new Error('The file could not be uploaded: '+uploadError.message);
    setUploadProgress(100);
   }
   const attachmentDetails={message_id:message.id,conversation_id:active.id,uploaded_by:session.user.id,bucket_id:'message-attachments',object_path:objectPath,file_name:file.name,mime_type:contentType,file_size:file.size,view_once:viewOnce};
   const {error:metadataError}=await supabase.from('message_attachments').insert(attachmentDetails);
   if(metadataError)throw new Error('The file uploaded, but its attachment details could not be saved: '+metadataError.message);
   fallbackAttachment={id:'pending-'+message.id,...attachmentDetails,playbackError:'The message was saved. Refresh the playback link if the media does not load.'};
   messageCommitted=true;
   setAttachmentFile(null);
  }
  if(fileOverride&&voiceDraft?.file===fileOverride)clearVoiceDraft();
  setReplyTo(null);setGroupPostMode(false);
  await loadMessages(active);
  await loadChats();
  setAnnouncement(file?(bodyOverride==='Voice message'?'Voice message sent.':'Attachment sent: '+file.name):'Message sent.');
  void playMessageSound('sent');
  if(sendingVoiceDraft)window.setTimeout(()=>messageInputRef.current?.focus(),0);
 }catch(error:any){
  const detail=error?.message||'Please check your connection and try again.';
  if(!messageCommitted){
   if(objectPath)await supabase.storage.from('message-attachments').remove([objectPath]).catch(()=>{});
   if(messageId)await supabase.from('messages').delete().eq('id',messageId);
   setDraft(originalDraft);
  }else if(createdMessage){
   // The server already accepted the message. Never delete it merely because
   // a later inbox refresh failed; keep it visible until the next reload.
   setMessages(old=>old.some(item=>item.id===createdMessage!.id)?old:[...old,{...createdMessage!,...(fallbackAttachment?{attachment:fallbackAttachment}:{}),receipts:[]}]);
  }
  const status=messageCommitted?'Your message was saved, but the chat could not fully refresh. '+detail:'Your message was not sent. '+detail;
  setError(status);setAnnouncement(status);speakStatus(status);
 }finally{
  setSending(false);setUploadProgress(0);
 }
}
 async function findContacts(){if(!supabase||!query.trim())return;const q=query.trim();if(q.includes('@')&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q)){speakStatus('That email address looks incomplete. Please check the address and try again.');setContacts([]);return;}if(/^[0-9+\s().-]+$/.test(q)){const normalized=q.replace(/[\s().-]/g,'');if(!/^\+[1-9]\d{7,14}$/.test(normalized)){speakStatus('That phone number looks incomplete. Enter the full international number, including the plus sign and country code.');setContacts([]);return;}}const {data,error}=await supabase.rpc('find_vicpro_contact',{contact_value:q});if(error){setError(error.message);speakStatus('I could not search for that contact right now. Please try again.');setContacts([]);}else{setContacts(data||[]);if(!(data||[]).length)speakStatus('No VicPro Phone account was found for those details. Check the email address, phone number or VicPro ID, or ask the person to register.');else speakStatus('Contact found: '+data[0].display_name+'. Select Message to open the conversation, then press V once for voice or V twice quickly for video.');}}
async function sendCallSignal(to:string,type:'offer'|'answer'|'ice'|'reject'|'hangup',payload:any){if(!supabase||!session||!callPeer.current)return;const {error}=await supabase.from('call_signals').insert({call_id:callPeer.current.callId,conversation_id:callPeer.current.conversationId,caller_id:session.user.id,callee_id:to,signal_type:type,payload});if(error)throw error;}
 function configurePeerConnection(peer:RTCPeerConnection,remoteUserId:string){
 peer.ontrack=(event)=>{
  const stream=event.streams?.[0]||new MediaStream([event.track]);
  if(event.track.kind==='audio'){
   const tracks=stream.getAudioTracks();
   const audioStream=new MediaStream(tracks.length?tracks:[event.track]);
   setCallState('The other caller microphone track has arrived. Starting speaker audio…');
   if(remoteAudio.current){
    remoteAudio.current.srcObject=audioStream;remoteAudio.current.muted=speakerMuted;remoteAudio.current.volume=1;
    void remoteAudio.current.play().then(()=>{
     setSpeakerBlocked(false);setCallState('Connected — two-way audio track received; speaker audio is on.');
     speakStatus('The other caller audio has connected. Speaker audio is on.');
    }).catch(()=>{
     setSpeakerBlocked(true);setCallState('Remote audio received, but speaker playback is blocked. Enable speaker audio.');
     setAnnouncement('The other caller audio reached VicPro, but speaker playback is blocked. Choose Enable speaker audio.');
    });
   }
   event.track.onunmute=()=>{if(remoteAudio.current)void remoteAudio.current.play().then(()=>{setSpeakerBlocked(false);setCallState('Remote microphone audio is active.');}).catch(()=>setSpeakerBlocked(true));};
   event.track.onended=()=>setCallState('The other caller audio track ended.');
  }
  const videoTracks=stream.getVideoTracks();
  if(videoTracks.length&&remoteVideo.current){
   remoteVideo.current.srcObject=new MediaStream(videoTracks);
   remoteVideo.current.muted=true;
   void remoteVideo.current.play().catch(()=>setAnnouncement('The other caller video could not start playing.'));
  }
  if(callTimeoutRef.current!==null){window.clearTimeout(callTimeoutRef.current);callTimeoutRef.current=null;}
 };
 peer.onicecandidate=e=>{
  if(e.candidate)void sendCallSignal(remoteUserId,'ice',e.candidate.toJSON()).catch(err=>setError('Call network setup failed: '+(err?.message||'ICE candidate could not be sent.')));
 };
 peer.onconnectionstatechange=()=>{
  if(peer.connectionState==='connected'){stopOutgoingRingback();if(!remoteAudio.current?.srcObject)setCallState('Network connected. Waiting for the other caller microphone audio…');}
  else if(peer.connectionState==='disconnected')setCallState('Call connection interrupted. Reconnecting…');
  else if(peer.connectionState==='failed'){
   setCallState('Call connection failed before audio could be established.');
   setError(callNetworkLabel.startsWith('Direct connection only')?'The call rang and was answered, but no usable TURN relay was available and the direct network route failed. Configure the Metered TURN secrets in Supabase and retry.':'The call rang and was answered, but the network could not establish the audio route. Check the Metered TURN relay and try again.');
  }
 };
 peer.oniceconnectionstatechange=()=>{
  if(peer.iceConnectionState==='checking')setCallState('Checking the direct and relay network routes…');
  else if(peer.iceConnectionState==='connected'||peer.iceConnectionState==='completed'){if(!remoteAudio.current?.srcObject)setCallState('Network route established. Waiting for the other caller audio track…');}
  else if(peer.iceConnectionState==='failed'){
   setCallState('Network route failed — no audio path could be established.');
   setError(callNetworkLabel.startsWith('Direct connection only')?'VicPro has no working TURN relay for this call. The ringtone and answer signal arrived, but the two devices could not establish a media route. Configure the Metered TURN credentials in Supabase.':'VicPro could not establish a media route. Check the Metered TURN service and the network connection.');
  }else if(peer.iceConnectionState==='disconnected')setCallState('Network interrupted. Trying to reconnect…');
 };
 peer.onicecandidateerror=(event)=>{const errorCode=Number((event as any).errorCode||0);if(errorCode)setCallState('A call network route failed (ICE error '+errorCode+'). Trying another route…');};
}
async function enableRemoteAudio(){
 if(!remoteAudio.current)return;
 remoteAudio.current.muted=false;remoteAudio.current.volume=1;
 try{await remoteAudio.current.play();setSpeakerBlocked(false);setSpeakerMuted(false);setCallState('Speaker audio enabled.');speakStatus('Speaker audio enabled.');}
 catch{setSpeakerBlocked(true);setError('Speaker audio is still blocked. Check that the browser tab is not muted and allow sound for VicPro Phone.');}
}
function toggleSpeaker(){
 if(!remoteAudio.current)return;
 remoteAudio.current.muted=!remoteAudio.current.muted;setSpeakerMuted(remoteAudio.current.muted);
 speakStatus(remoteAudio.current.muted?'Speaker muted':'Speaker on');
}
async function getCallIceServers(attempt:number):Promise<RTCIceServer[]>{
 const directIceServers:RTCIceServer[]=[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'}];
 if(!supabase){if(callGenerationRef.current===attempt)setCallNetworkLabel('Direct connection only — the VicPro relay service is unavailable.');return directIceServers;}
 try{
  const {data,error}=await supabase.functions.invoke('turn-credentials');
  const current=callGenerationRef.current===attempt;
  if(error||!Array.isArray(data?.iceServers)||!data.iceServers.length){
   if(current){setCallNetworkLabel('Direct connection only — TURN relay credentials were not returned.');setAnnouncement('VicPro could not obtain its Metered TURN relay credentials. The call will try a direct route, which may not work between different networks. The owner must configure METERED_APP_NAME and METERED_TURN_API_KEY in Supabase Edge Function Secrets.');}
   return directIceServers;
  }
  const hasTurnRelay=data.iceServers.some((server:any)=>{
   const urls=Array.isArray(server?.urls)?server.urls:[server?.urls];
   return urls.some((url:unknown)=>typeof url==='string'&&/^turns?:/i.test(url))&&typeof server?.username==='string'&&typeof server?.credential==='string';
  });
  if(!hasTurnRelay){
   if(current){setCallNetworkLabel('Direct connection only — the relay provider returned no TURN server.');setAnnouncement('The call relay returned STUN servers but no usable TURN relay. Direct calls may fail on different Wi-Fi or mobile networks.');}
   return directIceServers;
  }
  if(current)setCallNetworkLabel('TURN relay credentials received. VicPro can use a relay if a direct route is blocked.');
  return data.iceServers as RTCIceServer[];
 }catch{
  if(callGenerationRef.current===attempt){setCallNetworkLabel('Direct connection only — the TURN relay could not be reached.');setAnnouncement('VicPro could not reach the Metered TURN relay. It is trying a direct connection; calls on some networks may not connect.');}
  return directIceServers;
 }
}
function callContactPhone(phone:string,contactName:string){const normalized=String(phone||'').replace(/[\s().-]/g,'');if(!/^\+[1-9]\d{7,14}$/.test(normalized)){setAnnouncement('This contact does not have a valid international phone number.');return;}setAnnouncement('Opening your phone dialler to call '+contactName+'. Your mobile or telephone provider may charge for the call.');if(window.vicpro?.openPhoneDialer){void window.vicpro.openPhoneDialer(normalized).catch(()=>setAnnouncement('The phone dialler could not be opened on this device.'));return;}window.location.href='tel:'+normalized;} function isCurrentCallAttempt(attempt:number,userId:string,callId:string){return callGenerationRef.current===attempt&&session?.user?.id===userId&&callPeer.current?.callId===callId;}
async function startCall(kind:'voice'|'video'){
 if(kind==='voice'&&platformConfig?.feature_flags?.voice_calls===false){speakStatus('Internet voice calls are temporarily disabled by the VicPro administrator.');return;}
 if(kind==='video'&&platformConfig?.feature_flags?.video_calls===false){speakStatus('Video calls are temporarily disabled by the VicPro administrator.');return;}
 if(!active?.other?.id||!supabase){speakStatus('Open a VicPro Phone contact before placing a call.');return;}
 if(!channel.current||!callSignalReady){speakStatus('VicPro is still connecting its incoming-call service. Keep both accounts open and try again in a moment.');setCallState('Call service connecting');return;}
 if(callPeer.current||pc.current||call||incoming){speakStatus('VicPro is already handling a call. End that call before starting another one.');return;}
 const attempt=++callGenerationRef.current,callerId=session?.user?.id;
 if(!callerId){speakStatus('Sign in before starting a call.');return;}
 try{
  const target=active.other.id;
  const availability=await supabase.rpc('is_user_reachable',{target_user_id:target});
  if(attempt!==callGenerationRef.current||session?.user?.id!==callerId)return;
  if(availability.error)throw new Error('I could not check whether this person is online: '+availability.error.message);
  if(!availability.data){setCallState(active.title+' is currently unavailable');speakStatus('The person you\'re trying to reach, '+active.title+', is currently unavailable. Please try again later.');return;}
  const callId=crypto.randomUUID();callPeer.current={id:target,conversationId:active.id,callId};
  const {error:historyError}=await supabase.from('call_history').insert({call_id:callId,conversation_id:active.id,caller_id:callerId,callee_id:target,kind,status:'ringing'});
  if(!isCurrentCallAttempt(attempt,callerId,callId))return;
  if(historyError)setAnnouncement('Call started, but call history could not be recorded.');
  pendingCandidates.current=[];setSpeakerBlocked(false);setSpeakerMuted(false);setCallNetworkLabel('Checking the call relay service…');
  setCall(kind);setCallState('Requesting microphone permission…');
  const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:kind==='video'});
  if(!isCurrentCallAttempt(attempt,callerId,callId)){stream.getTracks().forEach(track=>track.stop());return;}
  localStream.current=stream;
  const audioTracks=stream.getAudioTracks();
  if(!audioTracks.length)throw new Error('The device did not provide a microphone audio track.');
  audioTracks.forEach(track=>{track.enabled=true;track.contentHint='speech';track.onended=()=>{if(isCurrentCallAttempt(attempt,callerId,callId)){setCallState('Your microphone disconnected. Check the device and microphone permission.');setAnnouncement('Your microphone disconnected during the call.');}};});
  if(localVideo.current)localVideo.current.srcObject=stream;
  const iceServers=await getCallIceServers(attempt);
  if(!isCurrentCallAttempt(attempt,callerId,callId)){stream.getTracks().forEach(track=>track.stop());if(localStream.current===stream)localStream.current=null;return;}
  const peer=new RTCPeerConnection({iceServers,iceCandidatePoolSize:4});pc.current=peer;configurePeerConnection(peer,target);
  stream.getTracks().forEach(track=>peer.addTrack(track,stream));
  const offer=await peer.createOffer();
  if(!isCurrentCallAttempt(attempt,callerId,callId)){peer.close();stream.getTracks().forEach(track=>track.stop());return;}
  await peer.setLocalDescription(offer);
  if(!isCurrentCallAttempt(attempt,callerId,callId)){peer.close();stream.getTracks().forEach(track=>track.stop());return;}
  await sendCallSignal(target,'offer',{...peer.localDescription?.toJSON(),kind});
  if(!isCurrentCallAttempt(attempt,callerId,callId)){void supabase.from('call_signals').delete().eq('call_id',callId);return;}
  setCallState('Ringing '+active.title+'… waiting for the answer');void startOutgoingRingback();
  speakStatus('The person you\'re trying to call, '+active.title+', is reachable. Please wait for the answer.');
  callTimeoutRef.current=window.setTimeout(()=>{if(isCurrentCallAttempt(attempt,callerId,callId)){void updateCallHistory(callId,'missed');endCall(true,(active?.title||'The person')+' is unavailable. Please try again later.','missed');}},30000);
 }catch(error:any){
  if(attempt!==callGenerationRef.current||session?.user?.id!==callerId)return;
  const message=/NotAllowed|Permission|denied/i.test(error?.name||'')?'Microphone permission was denied. Allow microphone access for VicPro Phone in your browser settings.':'Could not start call: '+(error?.message||'The call could not be started. Check microphone permission and try again.');
  setError(message);endCall(false,message,'failed');
 }
}
async function handleSignal(row:any){if(!session||row.callee_id!==session.user.id)return;const p={...row.payload,from:row.caller_id,conversation_id:row.conversation_id,call_id:row.call_id,type:row.signal_type};if(p.type==='offer'){if(callPeer.current)return;callPeer.current={id:p.from,conversationId:p.conversation_id,callId:p.call_id};speakStatus('Incoming '+(p.kind||'voice')+' call. Press Answer call or Decline call.');showSystemNotification('Incoming VicPro call','Incoming '+(p.kind||'voice')+' call. Open VicPro Phone to answer or decline.');setIncoming(p);startRingtone();return;}if(p.type==='reject'||p.type==='hangup'){if(callPeer.current?.callId!==p.call_id)return;stopOutgoingRingback();const wording=p.type==='reject'?'The call was declined':'The other person ended the call';stopRingtone();if(pc.current){endCall(false,wording+'.',p.type==='reject'?'rejected':'ended');}else{void updateCallHistory(p.call_id,p.type==='reject'?'rejected':'ended');callPeer.current=null;pendingCandidates.current=[];delete preCallCandidates.current[p.call_id];setIncoming(null);setCall(null);setCallState('');speakStatus(wording+'.');}return;}if(p.type==='ice'&&(!pc.current||callPeer.current?.callId!==p.call_id)){preCallCandidates.current[p.call_id]=[...(preCallCandidates.current[p.call_id]||[]),p.candidate];return;}if(!pc.current||callPeer.current?.callId!==p.call_id)return;if(p.type==='answer'){stopOutgoingRingback();setCallState('The person has answered. Connecting your call…');speakStatus('The person has answered. Connecting your call.');await pc.current.setRemoteDescription(new RTCSessionDescription(p));void updateCallHistory(p.call_id,'answered');for(const candidate of pendingCandidates.current.splice(0))try{await pc.current.addIceCandidate(new RTCIceCandidate(candidate));}catch{}}if(p.type==='ice'&&p.candidate){try{if(pc.current.remoteDescription)await pc.current.addIceCandidate(new RTCIceCandidate(p.candidate));else pendingCandidates.current.push(p.candidate);}catch{}}}
 async function acceptCall(){
 if(!incoming)return;
 const p=incoming;stopRingtone();
 if(p.test){setIncoming(null);setCall('voice');setCallState('Incoming-call simulation answered');speakStatus('You answered the simulated incoming call. This is an alert test only. No second person is connected.');return;}
 if(!supabase||!session)return;
 const callerId=session.user.id as string,attempt=++callGenerationRef.current;
 callPeer.current={id:p.from,conversationId:p.conversation_id,callId:p.call_id};
 pendingCandidates.current=preCallCandidates.current[p.call_id]||[];delete preCallCandidates.current[p.call_id];
 try{
  setCall(p.kind||'voice');setSpeakerBlocked(false);setSpeakerMuted(false);setCallNetworkLabel('Checking the call relay service…');setCallState('Requesting microphone permission…');
  const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:p.kind==='video'});
  if(!isCurrentCallAttempt(attempt,callerId,p.call_id)){stream.getTracks().forEach(track=>track.stop());return;}
  localStream.current=stream;
  const audioTracks=stream.getAudioTracks();
  if(!audioTracks.length)throw new Error('The device did not provide a microphone audio track.');
  audioTracks.forEach(track=>{track.enabled=true;track.contentHint='speech';track.onended=()=>{if(isCurrentCallAttempt(attempt,callerId,p.call_id)){setCallState('Your microphone disconnected. Check the device and microphone permission.');setAnnouncement('Your microphone disconnected during the call.');}};});
  if(localVideo.current)localVideo.current.srcObject=stream;
  const iceServers=await getCallIceServers(attempt);
  if(!isCurrentCallAttempt(attempt,callerId,p.call_id)){stream.getTracks().forEach(track=>track.stop());if(localStream.current===stream)localStream.current=null;return;}
  const peer=new RTCPeerConnection({iceServers,iceCandidatePoolSize:4});pc.current=peer;configurePeerConnection(peer,p.from);
  stream.getTracks().forEach(track=>peer.addTrack(track,stream));
  await peer.setRemoteDescription(new RTCSessionDescription(p));
  if(!isCurrentCallAttempt(attempt,callerId,p.call_id)){peer.close();stream.getTracks().forEach(track=>track.stop());return;}
  for(const candidate of pendingCandidates.current.splice(0)){
   try{await peer.addIceCandidate(new RTCIceCandidate(candidate));}catch(error:any){setError('A network candidate could not be added: '+(error?.message||'Unknown ICE error'));}
   if(!isCurrentCallAttempt(attempt,callerId,p.call_id)){peer.close();stream.getTracks().forEach(track=>track.stop());return;}
  }
  const answer=await peer.createAnswer();
  if(!isCurrentCallAttempt(attempt,callerId,p.call_id)){peer.close();stream.getTracks().forEach(track=>track.stop());return;}
  await peer.setLocalDescription(answer);
  if(!isCurrentCallAttempt(attempt,callerId,p.call_id)){peer.close();stream.getTracks().forEach(track=>track.stop());return;}
  await sendCallSignal(p.from,'answer',peer.localDescription?.toJSON());
  if(!isCurrentCallAttempt(attempt,callerId,p.call_id)){void supabase.from('call_signals').delete().eq('call_id',p.call_id);return;}
  void updateCallHistory(p.call_id,'answered');setIncoming(null);
  setCallState('Call answered. Checking the microphone and network route…');speakStatus('Call answered. VicPro is checking the audio connection.');
 }catch(error:any){
  if(attempt!==callGenerationRef.current||session?.user?.id!==callerId)return;
  const message=/NotAllowed|Permission|denied/i.test(error?.name||'')?'Microphone permission was denied. Allow microphone access for VicPro Phone in your browser settings.':'Could not answer call: '+(error?.message||'Check the microphone permission and try again.');
  setError(message);endCall(true,message,'failed');
 }
}
function endCall(notifyPeer=true,statusMessage='Call ended.',historyStatus='ended'){
 const peer=callPeer.current,callId=peer?.callId;
 const hadCall=!!(call||incoming||peer||pc.current||localStream.current);
 callGenerationRef.current+=1;stopRingtone();stopOutgoingRingback();
 if(callId)void updateCallHistory(callId,historyStatus);
 if(remoteAudio.current){remoteAudio.current.pause();remoteAudio.current.srcObject=null;remoteAudio.current.muted=false;}
 if(remoteVideo.current){remoteVideo.current.pause();remoteVideo.current.srcObject=null;}
 if(localVideo.current)localVideo.current.srcObject=null;
 const sharedScreen=screenStreamRef.current;screenStreamRef.current=null;screenSenderRef.current=null;
 if(sharedScreen)sharedScreen.getTracks().forEach(track=>track.stop());
 setScreenSharing(false);
 if(callTimeoutRef.current!==null){window.clearTimeout(callTimeoutRef.current);callTimeoutRef.current=null;}
 if(notifyPeer&&peer)void sendCallSignal(peer.id,'hangup',{}).catch(()=>{});
 callPeer.current=null;pendingCandidates.current=[];
 if(callId&&supabase)window.setTimeout(()=>{void supabase.from('call_signals').delete().eq('call_id',callId);},4000);
 pc.current?.close();pc.current=null;
 localStream.current?.getTracks().forEach(track=>{track.onended=null;track.stop();});localStream.current=null;
 setCallNetworkLabel('');setCall(null);setIncoming(null);setCallState('');
 if(statusMessage&&hadCall)speakStatus(statusMessage);
}
function declineCall(){stopRingtone();const peer=callPeer.current;if(peer&&!incoming?.test)void sendCallSignal(peer.id,'reject',{}).catch(()=>{});endCall(false,incoming?.test?'Incoming-call simulation declined.':'Call declined.','rejected');}
function captureVisualFrame(video:HTMLVideoElement|null):string|null{
 if(!video||video.readyState<2||!video.videoWidth||!video.videoHeight)return null;
 try{
  const scale=Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight));
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(video.videoWidth*scale));canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
  const context=canvas.getContext('2d');if(!context)return null;
  context.drawImage(video,0,0,canvas.width,canvas.height);
  const image=canvas.toDataURL('image/jpeg',.74);
  return image.length<=2500000?image:null;
 }catch{return null;}
}
function getLiveVisionFrameSignature(video:HTMLVideoElement|null):number[]|null{
 if(!video||video.readyState<2||!video.videoWidth||!video.videoHeight)return null;
 try{
  const canvas=document.createElement('canvas');canvas.width=32;canvas.height=18;
  const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)return null;
  context.drawImage(video,0,0,canvas.width,canvas.height);
  const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
  const signature:number[]=[];
  for(let index=0;index<pixels.length;index+=4){
   signature.push(pixels[index],pixels[index+1],pixels[index+2]);
  }
  return signature;
 }catch{return null;}
}
function getLiveVisionFrameDifference(previous:number[],current:number[]):number{
 if(previous.length!==current.length||!current.length)return 1;
 let totalDifference=0;
 for(let index=0;index<current.length;index++)totalDifference+=Math.abs(current[index]-previous[index]);
 return totalDifference/(current.length*255);
}
async function startAssistantScreenShare(){
 if(!navigator.mediaDevices?.getDisplayMedia){setAnnouncement('Screen sharing is not supported by this browser or device.');return;}
 try{
  const stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:5,max:10}},audio:false});
  assistantScreenStreamRef.current=stream;setAssistantScreenSharing(true);
  const track=stream.getVideoTracks()[0];if(track)track.onended=()=>stopAssistantScreenShare(true);
  setAnnouncement('Screen sharing is on. You can ask VicPro AI about what is on your screen using text chat or Voice Mode. One still image is shared when you send a question. Press Stop screen sharing when finished.');
 }catch(error:any){
  const message=error?.name==='NotAllowedError'?'Screen sharing was cancelled or permission was denied.':'Could not start screen sharing: '+(error?.message||'Check screen-sharing permission and try again.');
  setAnnouncement(message);
 }
}
function stopAssistantScreenShare(announce=true){
 const stream=assistantScreenStreamRef.current;assistantScreenStreamRef.current=null;
 if(stream)stream.getTracks().forEach(track=>{track.onended=null;track.stop();});
 if(assistantScreenVideoRef.current){assistantScreenVideoRef.current.pause();assistantScreenVideoRef.current.srcObject=null;}
 setAssistantScreenSharing(false);if(announce)setAnnouncement('VicPro AI screen sharing stopped. Voice mode can continue without screen access.');
}
async function startDescriberCamera(){
 if(!navigator.mediaDevices?.getUserMedia){setDescriberStatus('Camera access is not supported by this browser or device.');return;}
 setDescriberStatus('Requesting camera permission…');
 try{
  const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}},audio:false});
  describerCameraStreamRef.current=stream;setDescriberCameraActive(true);
  setDescriberStatus('Camera is on. VicPro captures and sends one still image only when you press Describe camera view.');
  setAnnouncement('Camera is on for VicPro AI Assistant. No image is sent until you press Describe camera view.');
 }catch(error:any){
  const message=error?.name==='NotAllowedError'?'Camera permission was denied. Allow camera access for VicPro Phone and try again.':error?.name==='NotFoundError'?'No camera was found on this device.':'Could not start the camera: '+(error?.message||'Check camera permission and try again.');
  setDescriberStatus(message);setAnnouncement(message);
 }
}
function stopDescriberCamera(announce=true){
 if(assistantLiveVisionActiveRef.current){
  assistantLiveVisionActiveRef.current=false;
  if(assistantLiveVisionTimerRef.current!==null){window.clearInterval(assistantLiveVisionTimerRef.current);assistantLiveVisionTimerRef.current=null;}
  assistantQueuedMessageRef.current=null;assistantLiveVisionLastDescriptionRef.current='';assistantLiveVisionLastFrameSignatureRef.current=null;assistantLiveVisionLastSentAtRef.current=0;
  setAssistantLiveVisionActive(false);setAssistantLiveVisionStatus('Live Vision Conversation is off because the camera was stopped.');
  if(assistantVoiceModeRef.current)stopAssistantVoiceMode(false);
 }
 const stream=describerCameraStreamRef.current;describerCameraStreamRef.current=null;
 if(stream)stream.getTracks().forEach(track=>track.stop());
 if(describerCameraVideoRef.current){describerCameraVideoRef.current.pause();describerCameraVideoRef.current.srcObject=null;}
 setDescriberCameraActive(false);
 if(announce){setDescriberStatus('Camera is off.');setAnnouncement('VicPro AI Assistant camera stopped.');}
}
async function stopLiveVisionConversation(announce=true){
 const wasActive=assistantLiveVisionActiveRef.current||!!describerCameraStreamRef.current;
 assistantLiveVisionActiveRef.current=false;
 if(assistantLiveVisionTimerRef.current!==null){window.clearInterval(assistantLiveVisionTimerRef.current);assistantLiveVisionTimerRef.current=null;}
 assistantQueuedMessageRef.current=null;assistantLiveVisionLastDescriptionRef.current='';assistantLiveVisionLastFrameSignatureRef.current=null;assistantLiveVisionLastSentAtRef.current=0;
 setAssistantLiveVisionActive(false);setAssistantLiveVisionStatus('Live Vision Conversation is off.');
 if(assistantVoiceModeRef.current)stopAssistantVoiceMode(false);
 if(describerCameraStreamRef.current)stopDescriberCamera(false);
 setDescriberStatus('Camera is off.');
 if(announce&&wasActive)setAnnouncement('Live Vision Conversation stopped. The camera and live microphone listening have been turned off.');
}
async function sendLiveVisionFrameUpdate(){
 if(!assistantLiveVisionActiveRef.current||assistantRequestInFlightRef.current||!!assistantReadingKeyRef.current)return;
 if(assistantVoiceSilenceTimerRef.current!==null)return;
 const signature=getLiveVisionFrameSignature(describerCameraVideoRef.current);
 if(!signature){setAssistantLiveVisionStatus('Live Vision Conversation is on. Waiting for the camera preview to become ready.');return;}
 const previousSignature=assistantLiveVisionLastFrameSignatureRef.current;
 if(!previousSignature){assistantLiveVisionLastFrameSignatureRef.current=signature;return;}
 const sceneDifference=getLiveVisionFrameDifference(previousSignature,signature);
 if(sceneDifference<0.09)return;
 const now=Date.now();
 if(now-assistantLiveVisionLastSentAtRef.current<20000)return;
 const image=captureVisualFrame(describerCameraVideoRef.current);
 if(!image){setAssistantLiveVisionStatus('Live Vision Conversation is on. The camera frame could not be prepared; VicPro will check again.');return;}
 assistantLiveVisionLastFrameSignatureRef.current=signature;
 assistantLiveVisionLastSentAtRef.current=now;
 const previous=assistantLiveVisionLastDescriptionRef.current;
 const prompt='Automatic Live Vision camera check. Previous scene description: '+(previous||'No previous scene description is available.')+'. The camera view has changed noticeably since the last AI update. Briefly describe only meaningful visible details in this current still frame. Do not claim that something is moving based on one still image. If the view changed only because of lighting or camera movement and there is no useful new detail, reply with exactly [NO_UPDATE] and nothing else.';
 await sendAssistantMessage(prompt,true,image,'live-camera',true);
}
async function startLiveVisionConversation(){
 if(assistantLiveVisionActiveRef.current)return;
 if(!supabase||!session?.user?.id){setAnnouncement('Sign in to VicPro before starting Live Vision Conversation.');return;}
 if(!describerCameraStreamRef.current)await startDescriberCamera();
 if(!describerCameraStreamRef.current)return;
 setAnnouncement('Camera permission granted. Preparing the live camera preview.');
 const deadline=Date.now()+6000;
 let firstImage:string|null=null;
 while(Date.now()<deadline){
  firstImage=captureVisualFrame(describerCameraVideoRef.current);
  if(firstImage)break;
  await new Promise(resolve=>window.setTimeout(resolve,250));
 }
 if(!firstImage){
  setDescriberStatus('The camera is on, but its preview is not ready. Try stopping the camera and starting it again.');
  setAnnouncement('The camera preview is not ready yet. Live Vision Conversation has not started.');
  return;
 }
 assistantLiveVisionActiveRef.current=true;assistantLiveVisionLastDescriptionRef.current='';assistantLiveVisionLastFrameSignatureRef.current=getLiveVisionFrameSignature(describerCameraVideoRef.current);assistantLiveVisionLastSentAtRef.current=Date.now();
 setAssistantLiveVisionActive(true);
 setAssistantLiveVisionStatus('Live Vision Conversation is on. VicPro compares small camera samples on this device and only sends a changed scene for AI analysis, no more than once every 20 seconds. Each AI update uses your AI Describer allowance and internet data.');
 setDescriberStatus('Live camera is active. Ask VicPro questions naturally; it will include the latest camera frame while this session is on.');
 const Recognition=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition;
 if(Recognition&&!assistantVoiceModeRef.current&&!assistantRecognitionRef.current)toggleAssistantVoiceMode();
 setAnnouncement(Recognition
  ?'Live Vision Conversation started. The camera is active and voice listening is on. Speak naturally or type a question. VicPro compares small camera samples on this device every 5 seconds and sends a changed scene for AI analysis no more often than once every 20 seconds.'
  :'Live Vision Conversation started. The camera is active and compares camera samples on this device every 5 seconds and sends changed scenes for AI analysis no more often than once every 20 seconds. Speech recognition is not available in this app window, but you can type questions and VicPro will include the current camera view.');
 if(assistantLiveVisionTimerRef.current!==null)window.clearInterval(assistantLiveVisionTimerRef.current);
 assistantLiveVisionTimerRef.current=window.setInterval(()=>{void sendLiveVisionFrameUpdate();},5000);
 await sendAssistantMessage('Live Vision Conversation has just started. Describe the current visible surroundings.',true,firstImage,'live-camera',true);
}

async function requestAssistantOnlineVoice(action:string,payload:Record<string,any>={}):Promise<Response>{
 if(!url||!session?.access_token||!key)throw new Error('Sign in to VicPro Phone before using online voices.');
 const response=await fetch(url+'/functions/v1/vicpro-online-voices',{
  method:'POST',
  headers:{Authorization:'Bearer '+session.access_token,apikey:key,'Content-Type':'application/json'},
  body:JSON.stringify({action,...payload})
 });
 if(!response.ok){const result=await response.json().catch(()=>null);throw new Error(result?.error||'The online voice service could not complete this request.');}
 return response;
}
function getAssistantOnlineAudioContext():AudioContext{
 const AudioContextCtor=window.AudioContext||(window as any).webkitAudioContext;
 if(!AudioContextCtor)throw new Error('This browser does not support online audio playback. Update the browser or use another supported browser.');
 if(!assistantOnlineAudioContextRef.current)assistantOnlineAudioContextRef.current=new AudioContextCtor();
 return assistantOnlineAudioContextRef.current;
}
function finishAssistantOnlineAudio(player:AssistantOnlineAudioPlayback){
 if(assistantOnlineAudioRef.current!==player)return;
 player.finished=true;player.source=null;assistantOnlineAudioRef.current=null;
 assistantReadingKeyRef.current=null;setAssistantReadingKey(null);setAssistantSpeechStatus('idle');setAnnouncement('Read aloud finished.');resumeAssistantVoiceModeAfterReply();
}
function startAssistantOnlineAudio(player:AssistantOnlineAudioPlayback){
 if(assistantOnlineAudioRef.current!==player||player.finished)return;
 const source=player.context.createBufferSource();
 source.buffer=player.buffer;source.connect(player.context.destination);
 source.onended=()=>{
  if(player.source!==source||player.paused)return;
  finishAssistantOnlineAudio(player);
 };
 player.source=source;player.startedAt=player.context.currentTime;player.paused=false;
 source.start(0,player.offset);
 setAssistantSpeechStatus('speaking');
}
function pauseAssistantOnlineAudio(player:AssistantOnlineAudioPlayback){
 if(assistantOnlineAudioRef.current!==player||player.paused||player.finished)return;
 player.offset=Math.min(player.buffer.duration,player.offset+Math.max(0,player.context.currentTime-player.startedAt));
 player.paused=true;
 const source=player.source;player.source=null;
 if(source){source.onended=null;try{source.stop();}catch{}}
 setAssistantSpeechStatus('paused');setAnnouncement('Read aloud paused.');
}
async function resumeAssistantOnlineAudio(player:AssistantOnlineAudioPlayback){
 if(assistantOnlineAudioRef.current!==player||!player.paused||player.finished)return;
 try{
  await player.context.resume();
  if(assistantOnlineAudioRef.current!==player||!player.paused||player.finished)return;
  if(player.offset>=player.buffer.duration){finishAssistantOnlineAudio(player);return;}
  startAssistantOnlineAudio(player);setAnnouncement('Read aloud resumed.');
 }catch{setAnnouncement('The browser could not resume audio playback. Press the read-aloud button again.');}
}
function clearAssistantOnlineAudio(){
 const player=assistantOnlineAudioRef.current;
 assistantOnlineAudioRef.current=null;
 if(player){
  player.finished=true;player.paused=true;
  const source=player.source;player.source=null;
  if(source){source.onended=null;try{source.stop();}catch{}}
 }
}
async function playAssistantOnlineText(text:string,keyName:string,voiceId:string){
 stopAssistantReadAloud(false);assistantReadingKeyRef.current=keyName;setAssistantReadingKey(keyName);setAssistantSpeechStatus('speaking');setAnnouncement('Preparing the selected online neural voice.');
 let context:AudioContext|null=null;
 try{
  context=getAssistantOnlineAudioContext();
  // Resume immediately during the user's button/keyboard activation, before network requests.
  const audioUnlock=context.resume();
  const googleVoice=voiceId.startsWith('google:'),azureVoice=voiceId.startsWith('azure:'),rawVoice=voiceId.replace(/^(?:edge|google|azure):/,'');
  const response=await requestAssistantOnlineVoice('synthesize',{text,voice:rawVoice,provider:googleVoice?'google-cloud':azureVoice?'microsoft-azure':'microsoft-edge'});
  const audioBlob=await response.blob();
  if(!audioBlob.size)throw new Error('The online voice service returned an empty audio file.');
  const encodedAudio=await audioBlob.arrayBuffer();
  const decodedAudio=await context.decodeAudioData(encodedAudio.slice(0));
  await audioUnlock;
  if(context.state!=='running')await context.resume();
  const player:AssistantOnlineAudioPlayback={context,buffer:decodedAudio,source:null,startedAt:0,offset:0,paused:true,finished:false};
  assistantOnlineAudioRef.current=player;
  startAssistantOnlineAudio(player);
  setAnnouncement('Reading aloud with your selected online neural voice. Press the same read-aloud button to pause or resume.');
 }catch(error:any){
  clearAssistantOnlineAudio();assistantReadingKeyRef.current=null;setAssistantReadingKey(null);setAssistantSpeechStatus('idle');
  setAnnouncement('The online neural voice could not be started. '+(error?.message||'Check your internet connection and try again.'));resumeAssistantVoiceModeAfterReply();
 }
}
function stopAssistantReadAloud(announce=false){
  try{const current=assistantUtteranceRef.current;if(current){current.onstart=null;current.onend=null;current.onerror=null;}window.speechSynthesis?.cancel?.();}catch{}
  clearAssistantOnlineAudio();assistantUtteranceRef.current=null;assistantReadingKeyRef.current=null;setAssistantReadingKey(null);setAssistantSpeechStatus('idle');if(announce)setAnnouncement('Read aloud stopped.');
 }
 function readAssistantAnswer(text:string,key='assistant-preview',voiceOverride?:SpeechSynthesisVoice){
  const detectedLanguage=detectAssistantSpeechLanguage(text,language),selectedId=selectedAssistantVoices[detectedLanguage]||'';
  if(assistantReadingKeyRef.current===key){
   const player=assistantOnlineAudioRef.current;
   if(player){if(player.paused){void resumeAssistantOnlineAudio(player);}else{pauseAssistantOnlineAudio(player);}return;}
   if(window.speechSynthesis?.paused){window.speechSynthesis.resume();setAssistantSpeechStatus('speaking');setAnnouncement('Read aloud resumed.');return;}
   if(window.speechSynthesis?.speaking){window.speechSynthesis.pause();setAssistantSpeechStatus('paused');setAnnouncement('Read aloud paused.');return;}
  }
  if(selectedId.startsWith('edge:')||selectedId.startsWith('google:')||selectedId.startsWith('azure:')){void playAssistantOnlineText(text,key,selectedId);return;}
  if(!('speechSynthesis' in window)){setAnnouncement('No device speech engine is available. Refresh the online voice list and choose an online voice.');resumeAssistantVoiceModeAfterReply();return;}
  const synthesis=window.speechSynthesis;stopAssistantReadAloud(false);
  try{
   const voices=synthesis.getVoices();if(voices.length)setAvailableAssistantVoices(voices);
   const selected=voices.find(voice=>selectedId===voice.name+'::'+voice.lang&&voice.lang.toLowerCase().split('-')[0]===detectedLanguage);
   const languageMatches=voices.filter(voice=>voice.lang.toLowerCase().split('-')[0]===detectedLanguage);
   const chosenVoice=voiceOverride||selected||languageMatches.find(voice=>voice.default)||languageMatches.find(voice=>/natural|neural/i.test(voice.name))||languageMatches[0]||null;
   const utterance=new SpeechSynthesisUtterance(text);
   if(chosenVoice){utterance.voice=chosenVoice;utterance.lang=chosenVoice.lang;}else utterance.lang=assistantSpeechLanguage[detectedLanguage]||'en-KE';
   utterance.rate=.95;utterance.pitch=1;utterance.volume=1;
   assistantUtteranceRef.current=utterance;assistantReadingKeyRef.current=key;setAssistantReadingKey(key);setAssistantSpeechStatus('speaking');
   utterance.onstart=()=>{if(assistantUtteranceRef.current===utterance)setAssistantSpeechStatus('speaking');};
   utterance.onend=()=>{if(assistantUtteranceRef.current===utterance){assistantUtteranceRef.current=null;assistantReadingKeyRef.current=null;setAssistantReadingKey(null);setAssistantSpeechStatus('idle');setAnnouncement('Read aloud finished.');resumeAssistantVoiceModeAfterReply();}};
   utterance.onerror=(event)=>{if(assistantUtteranceRef.current===utterance){assistantUtteranceRef.current=null;assistantReadingKeyRef.current=null;setAssistantReadingKey(null);setAssistantSpeechStatus('idle');if(event.error!=='canceled'&&event.error!=='interrupted')setAnnouncement('The selected voice could not read this response. Refresh the voice list and try another voice.');resumeAssistantVoiceModeAfterReply();}};
   synthesis.speak(utterance);setAnnouncement('Reading '+(key.startsWith('chat-message-')?'this message':'the VicPro AI Assistant response')+' aloud in '+detectedLanguage+'. Use Read aloud again on the same item to pause or resume.');
  }catch{assistantUtteranceRef.current=null;assistantReadingKeyRef.current=null;setAssistantReadingKey(null);setAssistantSpeechStatus('idle');setAnnouncement('The selected voice could not be started.');resumeAssistantVoiceModeAfterReply();}
 }
async function transcribeAssistantRecording(recording:Blob):Promise<string>{
 if(!url||!session?.access_token||!key)throw new Error('Your VicPro sign-in must be active before cloud dictation can be used.');
 if(recording.size>25*1024*1024)throw new Error('The recording is larger than 25 MB. Please record a shorter message.');
 const type=recording.type.toLowerCase();
 const extension=type.includes('mp4')||type.includes('m4a')?'mp4':type.includes('ogg')?'ogg':type.includes('wav')?'wav':'webm';
 const data=new FormData();data.append('audio',recording,'vicpro-dictation.'+extension);data.append('language',language.toLowerCase().split('-')[0]);
 const response=await fetch(url+'/functions/v1/vicpro-dictation',{method:'POST',headers:{Authorization:'Bearer '+session.access_token,apikey:key},body:data});
 const result=await response.json().catch(()=>null);
 if(!response.ok)throw new Error(result?.error||'The recording could not be transcribed.');
 if(typeof result?.text!=='string'||!result.text.trim())throw new Error('No speech was recognised. Please try again.');
 return result.text.trim();
}
async function startAssistantDictationRecorder(){
 if(!assistantCloudDictationEnabled){
  const accepted=window.confirm('VicPro will record your voice and send the recording to Groq for transcription. The recording is not saved by VicPro after transcription, but cloud dictation may incur usage charges on the Groq account. Select OK to enable cloud dictation, or Cancel to leave it off.');
  if(!accepted){setAnnouncement('Cloud dictation remains off. You can type your message or enable Cloud dictation in Assistant Settings.');return;}
  setAssistantCloudDictationEnabled(true);
  const userId=session?.user?.id as string|undefined;
  if(userId)try{localStorage.setItem('vicpro-assistant-preferences:'+userId,JSON.stringify({voices:selectedAssistantVoices,voiceLanguage:assistantVoiceLanguageFilter,autoRead:assistantAutoRead,webAccess:assistantAutoWebSearch,autoSendDictation:assistantAutoSendDictation,cloudDictation:true}));}catch{}
 }
 if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){
  setAnnouncement('This app cannot access microphone recording on this device. Check the microphone permission and update Android System WebView or Windows privacy settings.');
  return;
 }
 try{
  const stream=await navigator.mediaDevices.getUserMedia({audio:true});
  const mimeOptions=['audio/webm;codecs=opus','audio/webm','audio/mp4','audio/ogg;codecs=opus'];
  const mimeType=mimeOptions.find(type=>typeof MediaRecorder.isTypeSupported==='function'&&MediaRecorder.isTypeSupported(type))||'';
  const recorder=new MediaRecorder(stream,mimeType?{mimeType}:undefined);
  assistantDictationChunksRef.current=[];assistantDictationBaseRef.current=assistantDraft.trim();
  assistantDictationCancelledRef.current=false;assistantDictationStopRequestedRef.current=false;assistantDictationFailedRef.current=false;
  assistantDictationStreamRef.current=stream;assistantDictationRecorderRef.current=recorder;
  recorder.ondataavailable=(event:BlobEvent)=>{if(event.data?.size)assistantDictationChunksRef.current.push(event.data);};
  recorder.onerror=()=>{assistantDictationFailedRef.current=true;setAnnouncement('Microphone recording failed. Check microphone permission and try again.');};
  recorder.onstop=async()=>{
   const wasCancelled=assistantDictationCancelledRef.current;
   const chunks=assistantDictationChunksRef.current.slice();assistantDictationChunksRef.current=[];
   stream.getTracks().forEach(track=>track.stop());
   if(assistantDictationStreamRef.current===stream)assistantDictationStreamRef.current=null;
   if(assistantDictationRecorderRef.current===recorder)assistantDictationRecorderRef.current=null;
   setAssistantListening(false);
   if(wasCancelled){setAssistantTranscribing(false);return;}
   if(assistantDictationFailedRef.current){setAssistantTranscribing(false);setAnnouncement('Dictation ended because recording failed. Please try again.');return;}
   const blob=new Blob(chunks,{type:recorder.mimeType||'audio/webm'});
   if(!blob.size){setAssistantTranscribing(false);setAnnouncement('No audio was captured. Check your microphone and try again.');return;}
   setAssistantTranscribing(true);setAnnouncement('Recording stopped. VicPro is converting your speech into text.');
   try{
    const transcript=await transcribeAssistantRecording(blob);
    const combined=[assistantDictationBaseRef.current,transcript].filter(Boolean).join(' ');
    assistantDictationTextRef.current=transcript;setAssistantDraft(combined);
    if(assistantAutoSendDictation){setAnnouncement('Dictation complete. Sending your recognised message to VicPro AI now.');await sendAssistantMessage(combined);}else{setAnnouncement('Dictation complete. The recognised text has been added to the message box. Review it, then press Send.');}
   }catch(error:any){
    setAnnouncement('Dictation could not be transcribed. '+(error?.message||'Please try again or type your message.'));
   }finally{
    setAssistantTranscribing(false);assistantDictationTextRef.current='';assistantDictationBaseRef.current='';assistantDictationStopRequestedRef.current=false;assistantDictationCancelledRef.current=false;
    window.setTimeout(()=>assistantInputRef.current?.focus(),0);
   }
  };
  recorder.start(1000);setAssistantListening(true);
  setAnnouncement('Dictation is recording. Speak clearly, then press Stop dictation. Your recording will be transcribed after you stop.');
  window.setTimeout(()=>assistantInputRef.current?.focus(),0);
 }catch(error:any){
  const denied=error?.name==='NotAllowedError'||error?.name==='PermissionDeniedError';
  setAssistantListening(false);setAnnouncement(denied?'Microphone access was denied. Allow microphone access for VicPro Phone in Windows or Android settings, then try again.':'Microphone recording could not start. '+(error?.message||'Check the microphone connection and try again.'));
 }
}
function finishAssistantDictation(){
 const recorder=assistantDictationRecorderRef.current;
 if(recorder&&recorder.state!=='inactive'){
  assistantDictationStopRequestedRef.current=true;setAnnouncement('Dictation stopped. VicPro is transcribing the recording now.');
  try{recorder.stop();}catch{setAssistantListening(false);setAnnouncement('The recording could not be stopped cleanly. Please try again.');}
  return;
 }
 const recognition=assistantRecognitionRef.current;
 if(!recognition){setAnnouncement('There is no active dictation to stop.');return;}
 assistantDictationStopRequestedRef.current=true;
 setAnnouncement('Dictation stopped. Review the recognised text in the message box, then press Send when you are ready.');
 try{recognition.stop();}catch{if(assistantRecognitionRef.current===recognition)assistantRecognitionRef.current=null;setAssistantListening(false);}
}
function cancelAssistantDictation(){
 const recognition=assistantRecognitionRef.current,recorder=assistantDictationRecorderRef.current,stream=assistantDictationStreamRef.current;
 assistantDictationCancelledRef.current=true;assistantDictationStopRequestedRef.current=true;assistantDictationTextRef.current='';
 const previous=assistantDictationBaseRef.current;assistantDictationBaseRef.current='';
 if(recognition){try{recognition.abort?.();}catch{try{recognition.stop();}catch{}}}
 if(recorder&&recorder.state!=='inactive'){try{recorder.stop();}catch{}}
 if(stream)stream.getTracks().forEach(track=>track.stop());
 assistantRecognitionRef.current=null;assistantDictationRecorderRef.current=null;assistantDictationStreamRef.current=null;assistantDictationChunksRef.current=[];
 setAssistantListening(false);setAssistantTranscribing(false);setAssistantDraft(previous);
 setAnnouncement('Dictation cancelled. The recorded and dictated words were discarded.');
}
function toggleAssistantVoiceInput(){
 if(assistantVoiceModeRef.current){setAnnouncement('Stop Voice mode before starting a separate dictated message.');return;}
 if(assistantRecognitionRef.current||assistantDictationRecorderRef.current){finishAssistantDictation();return;}
 const Recognition=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition;
 const nativeApp=!!window.vicpro?.platform||!!(window as any).Capacitor?.isNativePlatform?.();
 if(nativeApp||!Recognition){void startAssistantDictationRecorder();return;}
 try{
  const recognition=new Recognition();assistantDictationTextRef.current='';assistantDictationBaseRef.current=assistantDraft.trim();
  assistantDictationFailedRef.current=false;assistantDictationCancelledRef.current=false;assistantDictationStopRequestedRef.current=false;assistantRecognitionRef.current=recognition;
  recognition.lang=assistantSpeechLanguage[language]||'en-KE';recognition.continuous=true;recognition.interimResults=true;recognition.maxAlternatives=1;
  recognition.onstart=()=>{setAssistantListening(true);setAnnouncement('Dictation is listening. Speak clearly, then press Stop dictation.');};
  recognition.onresult=(event:any)=>{const phrases:string[]=[];const startIndex=Number.isInteger(event.resultIndex)?event.resultIndex:0;for(let i=startIndex;i<event.results.length;i++){const result=event.results[i],phrase=result?.[0]?.transcript;if(result?.isFinal&&phrase)phrases.push(phrase.trim());}if(phrases.length)assistantDictationTextRef.current=[assistantDictationTextRef.current,...phrases].filter(Boolean).join(' ').trim();};
  recognition.onerror=(event:any)=>{if(event?.error==='no-speech'||(event?.error==='aborted'&&assistantDictationStopRequestedRef.current))return;assistantDictationFailedRef.current=true;setAnnouncement(event?.error==='not-allowed'?'Microphone permission was denied. Allow microphone access and try again.':'Dictation could not continue. You can type your message instead.');};
  recognition.onend=()=>{
   if(!assistantDictationCancelledRef.current&&!assistantDictationFailedRef.current&&!assistantDictationStopRequestedRef.current&&assistantRecognitionRef.current===recognition){try{recognition.start();return;}catch{}}
   if(assistantRecognitionRef.current===recognition)assistantRecognitionRef.current=null;setAssistantListening(false);
   const dictated=assistantDictationTextRef.current.trim();
   if(!assistantDictationCancelledRef.current&&!assistantDictationFailedRef.current&&dictated){const combined=[assistantDictationBaseRef.current,dictated].filter(Boolean).join(' ');setAssistantDraft(combined);if(assistantAutoSendDictation){setAnnouncement('Dictation stopped. Sending your recognised message to VicPro AI now.');void sendAssistantMessage(combined);}else setAnnouncement('Dictation stopped. The recognised text is ready. Review it, then press Send to VicPro AI.');}
   else if(!assistantDictationCancelledRef.current&&!assistantDictationFailedRef.current)setAnnouncement('Dictation stopped. No speech was captured.');
   assistantDictationTextRef.current='';assistantDictationBaseRef.current='';assistantDictationCancelledRef.current=false;assistantDictationStopRequestedRef.current=false;
  };
  recognition.start();setAssistantListening(true);setAnnouncement('Dictation started. Speak your message, then press Stop dictation. Review the text and press Send separately.');window.setTimeout(()=>assistantInputRef.current?.focus(),0);
 }catch{assistantDictationFailedRef.current=true;setAssistantListening(false);assistantRecognitionRef.current=null;setAnnouncement('Dictation could not start. Check microphone permission or type your message instead.');}
}
function clearAssistantVoiceSilenceTimer(){if(assistantVoiceSilenceTimerRef.current!==null){window.clearTimeout(assistantVoiceSilenceTimerRef.current);assistantVoiceSilenceTimerRef.current=null;}}
function resumeAssistantVoiceModeAfterReply(){
 if(!assistantVoiceModeRef.current)return;
 window.setTimeout(()=>{
  if(assistantVoiceModeRef.current&&!assistantRecognitionRef.current&&!assistantReadingKeyRef.current&&!assistantRequestInFlightRef.current)startAssistantVoiceModeRecognition();
 },250);
}
function assistantVoiceTranscriptIsEcho(phrase:string){
 const reply=assistantVoiceLastReplyRef.current.toLocaleLowerCase().replace(/[^\p{L}\p{N} ]/gu,' ').replace(/\s+/g,' ').trim();
 const candidate=phrase.toLocaleLowerCase().replace(/[^\p{L}\p{N} ]/gu,' ').replace(/\s+/g,' ').trim();
 if(candidate.length<12||reply.length<20)return false;if(reply.includes(candidate))return true;
 const words=candidate.split(' ').filter(word=>word.length>2);if(words.length<4)return false;
 const replyWords=new Set(reply.split(' '));return words.filter(word=>replyWords.has(word)).length/words.length>=0.72;
}
function submitAssistantVoiceTurn(){
 const transcript=[assistantDictationBaseRef.current,assistantDictationTextRef.current].filter(Boolean).join(' ').trim();
 assistantDictationBaseRef.current='';assistantDictationTextRef.current='';assistantVoiceLastSpeechAtRef.current=0;assistantDictationStopRequestedRef.current=false;
 if(!assistantVoiceModeRef.current)return;
 if(transcript&&!assistantDictationCancelledRef.current&&!assistantDictationFailedRef.current){
  setAssistantDraft('');setAnnouncement('You have been quiet for 20 seconds. VicPro AI is preparing your answer.');
  void sendAssistantMessage(transcript,true);
 }else{
  window.setTimeout(()=>{if(assistantVoiceModeRef.current&&!assistantRecognitionRef.current&&!assistantReadingKeyRef.current&&!assistantRequestInFlightRef.current)startAssistantVoiceModeRecognition();},ASSISTANT_VOICE_RESTART_MS);
 }
}
function stopAssistantVoiceMode(announce=true){
 assistantVoiceModeRef.current=false;setAssistantVoiceModeActive(false);clearAssistantVoiceSilenceTimer();
 assistantDictationCancelledRef.current=true;assistantDictationStopRequestedRef.current=true;const recognition=assistantRecognitionRef.current;if(recognition){try{recognition.stop();}catch{}}
 assistantRecognitionRef.current=null;assistantDictationTextRef.current='';assistantDictationBaseRef.current='';assistantVoiceLastSpeechAtRef.current=0;
 setAssistantListening(false);stopAssistantReadAloud(false);if(announce)setAnnouncement('VicPro AI Voice mode stopped.');
}
function startAssistantVoiceModeRecognition(){
 if(!assistantVoiceModeRef.current||assistantRecognitionRef.current||assistantReadingKeyRef.current||assistantBusy||assistantRequestInFlightRef.current)return;
 const Recognition=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition;
 if(!Recognition){assistantVoiceModeRef.current=false;setAssistantVoiceModeActive(false);setAnnouncement('Live Voice mode is not available in this browser. Use Dictate message and Send instead.');return;}
 try{
  const recognition=new Recognition();assistantDictationTextRef.current='';
  assistantDictationFailedRef.current=false;assistantDictationCancelledRef.current=false;assistantRecognitionRef.current=recognition;
  recognition.lang=assistantSpeechLanguage[language]||'en-KE';recognition.continuous=true;recognition.interimResults=true;recognition.maxAlternatives=1;
  recognition.onstart=()=>{if(assistantRecognitionRef.current===recognition)setAssistantListening(true);};
  recognition.onresult=(event:any)=>{
   if(assistantRecognitionRef.current!==recognition||!assistantVoiceModeRef.current)return;
   const phrases:string[]=[];for(let i=0;i<event.results.length;i++){const phrase=event.results[i]?.[0]?.transcript?.trim();if(phrase&&!assistantVoiceTranscriptIsEcho(phrase))phrases.push(phrase);}
   const transcript=phrases.join(' ').trim();if(!transcript)return;
   assistantDictationTextRef.current=transcript;assistantVoiceLastSpeechAtRef.current=Date.now();
   setAssistantDraft([assistantDictationBaseRef.current,transcript].filter(Boolean).join(' '));
   clearAssistantVoiceSilenceTimer();
   assistantVoiceSilenceTimerRef.current=window.setTimeout(()=>{
    assistantVoiceSilenceTimerRef.current=null;
    if(!assistantVoiceModeRef.current)return;
    assistantDictationStopRequestedRef.current=true;
    const activeRecognition=assistantRecognitionRef.current;
    if(activeRecognition){try{activeRecognition.stop();}catch{assistantRecognitionRef.current=null;setAssistantListening(false);submitAssistantVoiceTurn();}}
    else submitAssistantVoiceTurn();
   },ASSISTANT_VOICE_SILENCE_MS);
  };
  recognition.onerror=(event:any)=>{
   if(assistantRecognitionRef.current!==recognition)return;
   if(event?.error==='no-speech'||(event?.error==='aborted'&&assistantDictationStopRequestedRef.current))return;
   if(event?.error==='not-allowed'||event?.error==='service-not-allowed'){
    assistantVoiceModeRef.current=false;setAssistantVoiceModeActive(false);clearAssistantVoiceSilenceTimer();
    setAnnouncement('Microphone permission was denied. Allow microphone access, then start Voice mode again.');
   }else{assistantDictationFailedRef.current=true;setAnnouncement('Voice mode could not continue listening. Check microphone permission and try again.');}
  };
  recognition.onend=()=>{
   if(assistantRecognitionRef.current!==recognition)return;
   assistantRecognitionRef.current=null;
   setAssistantListening(false);
   if(!assistantVoiceModeRef.current)return;
   const segment=assistantDictationTextRef.current.trim();
   if(segment)assistantDictationBaseRef.current=[assistantDictationBaseRef.current,segment].filter(Boolean).join(' ').trim();
   assistantDictationTextRef.current='';
   if(assistantDictationStopRequestedRef.current){
    submitAssistantVoiceTurn();
   }else{
    // Some browsers end SpeechRecognition periodically. Keep the same 20-second
    // quiet timer alive and continue the current utterance instead of sending early.
    window.setTimeout(()=>{if(assistantVoiceModeRef.current&&!assistantRecognitionRef.current&&!assistantReadingKeyRef.current&&!assistantRequestInFlightRef.current)startAssistantVoiceModeRecognition();},ASSISTANT_VOICE_RESTART_MS);
   }
  };
  recognition.start();setAssistantListening(true);
 }catch{assistantRecognitionRef.current=null;assistantVoiceModeRef.current=false;setAssistantVoiceModeActive(false);setAssistantListening(false);clearAssistantVoiceSilenceTimer();setAnnouncement('Voice mode could not start. Check microphone permission and try again.');}
}
function toggleAssistantVoiceMode(){
 if(assistantVoiceModeRef.current){stopAssistantVoiceMode();return;}
 if(assistantRecognitionRef.current){setAnnouncement('Stop the current dictation before starting Voice mode.');return;}
 assistantDictationTextRef.current='';assistantDictationBaseRef.current='';assistantVoiceLastSpeechAtRef.current=0;
 assistantDictationFailedRef.current=false;assistantDictationCancelledRef.current=false;assistantDictationStopRequestedRef.current=false;clearAssistantVoiceSilenceTimer();
 assistantVoiceModeRef.current=true;setAssistantVoiceModeActive(true);
 setAnnouncement('VicPro AI Voice mode is on and listening. Speak naturally. VicPro waits 20 seconds after your last words before sending your question. Its microphone pauses while the answer is spoken, then listening resumes automatically. Use Interrupt reply and listen to stop an answer early.');
 startAssistantVoiceModeRecognition();
}
async function refreshAssistantVoices(){
 if('speechSynthesis' in window){
  const synthesis=window.speechSynthesis;setAssistantVoiceStatus('Refreshing device and browser voices…');
  const update=(finalCheck=false)=>{const voices=synthesis.getVoices();if(voices.length){setAvailableAssistantVoices(voices);speechVoicesRef.current=voices;setAssistantVoiceStatus('Found '+voices.length+' voices available through this device or browser. On Windows, this may include OneCore and SAPI voices, including Narrator natural voices when Windows exposes them to other applications. On Android, this comes from the phone’s selected text-to-speech engine, such as Google Speech Services when installed. The website lists voices exposed by the current browser.');}else if(finalCheck){setAssistantVoiceStatus('No device voices were reported yet. On Windows, check Settings, Accessibility, Narrator, and install any natural voices you want to use, then refresh. On Android, check that a text-to-speech engine such as Google Speech Services is installed and enabled.');}};
  update();[250,750,1500,3000].forEach(delay=>window.setTimeout(()=>update(delay===3000),delay));
 }else setAssistantVoiceStatus('Device and browser voices are not available in this app.');
 setOnlineAssistantVoiceStatus('Connecting to the online neural voice service…');
 try{
  const response=await requestAssistantOnlineVoice('voices');const result=await response.json();
  const list=Array.isArray(result?.voices)?result.voices:[];
  setOnlineAssistantVoices(list);
  const microsoftCount=list.filter((voice:any)=>voice.provider==='microsoft-azure').length;
  const googleCount=list.filter((voice:any)=>voice.provider==='google-cloud').length;
  const microsoftStatus=result?.microsoftAzureConfigured===true?(microsoftCount?microsoftCount+' Microsoft Azure neural voices ready.':(result?.azureWarning||'Microsoft Azure Speech is configured but returned no voices.')):'Microsoft Azure voices are not configured. Add AZURE_SPEECH_KEY and AZURE_SPEECH_REGION to Supabase Edge Function Secrets.';
  const googleStatus=result?.googleConfigured===true?(googleCount?googleCount+' Google Cloud voices ready.':(result?.googleWarning||'Google Cloud Text-to-Speech is configured but returned no voices.')):'Google Cloud voices are not configured. Add GOOGLE_TTS_API_KEY to Supabase Edge Function Secrets.';
  setOnlineAssistantVoiceStatus(list.length?'Online cloud voice catalogue ready: '+list.length+' voices. '+microsoftStatus+' '+googleStatus:'No online cloud voices are currently available. '+microsoftStatus+' '+googleStatus+' Browser and device voices remain listed separately.');
 }catch(error:any){
  setOnlineAssistantVoiceStatus('Online voices could not be loaded. Check your internet connection and try again. '+(error?.message||''));
 }
}
function chooseAssistantVoiceForLanguage(voiceId:string){
 const next={...selectedAssistantVoices};if(voiceId)next[assistantVoiceLanguageFilter]=voiceId;else delete next[assistantVoiceLanguageFilter];setSelectedAssistantVoices(next);
 setAnnouncement(voiceId?'Voice selected for '+assistantVoiceLanguageFilter+'. Choose Save settings to keep this choice.':'Voice selection cleared for '+assistantVoiceLanguageFilter+'.');
}
function saveAssistantVoiceSettings(){
 const userId=session?.user?.id as string|undefined;if(!userId){setAnnouncement('Sign in to save your VicPro AI voice preferences.');return;}
 try{localStorage.setItem('vicpro-assistant-preferences:'+userId,JSON.stringify({voices:selectedAssistantVoices,voiceLanguage:assistantVoiceLanguageFilter,autoRead:assistantAutoRead,webAccess:assistantAutoWebSearch,autoSendDictation:assistantAutoSendDictation,cloudDictation:assistantCloudDictationEnabled}));setAnnouncement('VicPro AI voice and Assistant preferences saved for this account only.');}
 catch{setAnnouncement('VicPro AI preferences could not be saved on this device.');}
}
function previewSelectedAssistantVoice(){
 const voiceId=selectedAssistantVoices[assistantVoiceLanguageFilter];const samples:Record<string,string>={en:'Hello! This is a preview of the voice you selected for VicPro Phone.',sw:'Habari! Hii ni sauti uliyochagua kwa VicPro Phone.',fr:'Bonjour ! Ceci est un aperçu de la voix que vous avez choisie.',es:'¡Hola! Esta es una muestra de la voz que has elegido.',de:'Hallo! Dies ist eine Vorschau der ausgewählten Stimme.',nl:'Hallo! Dit is een voorbeeld van de stem die je hebt gekozen.',fi:'Hei! Tämä on esikatselu valitsemastasi äänestä.'};
 if(!voiceId){setAnnouncement('Choose a voice for this language before previewing it.');return;}
 if(voiceId.startsWith('edge:')||voiceId.startsWith('google:')||voiceId.startsWith('azure:')){void playAssistantOnlineText(samples[assistantVoiceLanguageFilter]||samples.en,'assistant-selected-voice-preview',voiceId);return;}
 const selected=availableAssistantVoices.find(voice=>voice.name+'::'+voice.lang===voiceId);
 if(!selected){setAnnouncement('This voice is not available in the current browser or device. Refresh the voice list or choose another voice.');return;}
 readAssistantAnswer(samples[assistantVoiceLanguageFilter]||samples.en,'assistant-selected-voice-preview',selected);
}
function openAssistantMenu(){setAssistantEmojiPicker(false);setTab('assistant-menu');setActive(null);window.setTimeout(()=>assistantMenuButtonRefs.current[0]?.focus(),80);}
function closeAssistantChat(){stopLiveVisionConversation(false);stopAssistantVoiceMode(false);stopAssistantScreenShare(false);if(assistantRecognitionRef.current||assistantDictationRecorderRef.current)cancelAssistantDictation();setAssistantEmojiPicker(false);stopAssistantReadAloud(false);setTab('assistant-menu');setAnnouncement('VicPro AI Assistant chat closed. Assistant menu.');window.setTimeout(()=>assistantMenuButtonRefs.current[0]?.focus(),80);}
function closeAssistantMenu(){setTab('home');setActive(null);setInboxView('all');setAnnouncement('VicPro AI Assistant menu closed. Home screen.');window.setTimeout(()=>document.getElementById('home-navigation')?.focus(),80);}
function closeAssistantSettings(){setTab('assistant');setAnnouncement('VicPro AI Assistant settings closed. Back to chat.');window.setTimeout(()=>assistantInputRef.current?.focus(),80);}
function closeChatSettings(){closePanel();setAnnouncement('Chat settings closed.');}
async function clearAllMyChats(){
 if(!supabase||!session||clearingMyChats)return;
 const confirmed=window.confirm('Delete all chats from your own VicPro account? You will leave your direct and group conversations and their history will disappear from your chat list. Messages and attachments will remain available to other participants. If you created a group, its administrator role will be transferred to a remaining member.');
 if(!confirmed)return;
 setClearingMyChats(true);setError('');
 try{
  const {data,error:clearError}=await supabase.functions.invoke('vicpro-user-chats',{body:{action:'clear-all-my-chats'}});
  if(clearError||data?.cleared!==true)throw new Error(data?.error||clearError?.message||'VicPro could not clear your chats.');
  setChats([]);setActive(null);setMessages([]);setMessageReactions({});setReplyTo(null);
  setGroupMembers([]);setGroupManagerOpen(false);setGroupManageMode('menu');setGroupPostMode(false);
  setNotificationMutes({});setFavoriteChatIds([]);localStorage.setItem('vicpro-favorite-chats','[]');
  setMessageMenuFor(null);setMoreReactionsFor(null);setReactingTo(null);setDraft('');
  await loadChats();
  const transferred=Number(data.group_admins_transferred||0);
  const detail=transferred>0?' Administrator rights were transferred for '+transferred+' group'+(transferred===1?'':'s')+'.':'';
  const message=(data.message||'Your chats were removed from your VicPro account.')+detail;
  setAnnouncement(message);
  speakStatus(message);
 }catch(clearError:unknown){
  const message=clearError instanceof Error?clearError.message:'Your chats could not be cleared. Please try again.';
  setError(message);setAnnouncement(message);speakStatus(message);
 }finally{
  setClearingMyChats(false);
 }
}
function handleChatListKeyDown(event:ReactKeyboardEvent<HTMLButtonElement>,chat:Chat,control:'open'|'status'){
 if(event.key==='ArrowRight'&&control==='open'&&!chat.is_group){event.preventDefault();document.getElementById('chat-status-'+chat.id)?.focus();return;}
 if(event.key==='ArrowLeft'&&control==='status'){event.preventDefault();document.getElementById('chat-open-'+chat.id)?.focus();return;}
 if(event.key==='ArrowDown'||event.key==='ArrowUp'){
  event.preventDefault();
  const buttons=Array.from(document.querySelectorAll<HTMLButtonElement>('.chat-open-button'));
  const current=buttons.findIndex(button=>button.id==='chat-open-'+chat.id);
  if(current<0||!buttons.length)return;
  const next=event.key==='ArrowDown'?(current+1)%buttons.length:(current-1+buttons.length)%buttons.length;
  buttons[next]?.focus();
 }
}
function closeActiveConversation(){
 setActive(null);setMessages([]);setReplyTo(null);setMessageMenuFor(null);setMoreReactionsFor(null);setReactingTo(null);setShowAttachMenu(false);setShowEmojiPicker(false);setAttachmentFile(null);setDraft('');setTab('chats');setInboxView('all');
 window.setTimeout(()=>document.getElementById('conversation-search')?.focus(),0);
 setAnnouncement('Chat closed. Search chats to open another conversation.');
}
function formatContactLastSeen(value:string){
 const date=new Date(value);return Number.isNaN(date.getTime())?'Last seen unavailable':date.toLocaleString([], {dateStyle:'medium',timeStyle:'short'});
}
async function openContactInfo(chat:Chat){
 if(!supabase||!session||chat.is_group)return;
 setContactInfoTarget(chat);setContactInfoLoading(true);setContactReportOpen(false);setContactReportReason('');
 setContactInfoData(chat.other||null);setContactInfoBlocked(false);
 try{
  const [profileResult,blockResult]=await Promise.all([
   supabase.rpc('get_conversation_contact_info',{target_conversation_id:chat.id}),
   chat.other?.id?supabase.from('user_blocks').select('blocked_user_id').eq('blocker_id',session.user.id).eq('blocked_user_id',chat.other.id).maybeSingle():Promise.resolve({data:null,error:null} as any)
  ]);
  if(profileResult.error)throw profileResult.error;
  const record=Array.isArray(profileResult.data)?profileResult.data[0]:profileResult.data;
  if(record)setContactInfoData(record);
  if(blockResult.error)throw blockResult.error;
  setContactInfoBlocked(!!blockResult.data);
 }catch(error:any){setError('Contact information could not be fully loaded: '+(error?.message||'Please try again.'));}
 finally{setContactInfoLoading(false);}
}
async function openContactStatuses(chat:Chat){
 if(!supabase||!chat.other?.id)return;
 setStatusViewerTarget(chat);setStatusViewerItems([]);setStatusViewerLoading(true);
 try{
  const {data,error}=await supabase.from('user_statuses').select('id,status_type,text_content,media_path,media_mime_type,created_at,expires_at').eq('owner_id',chat.other.id).gt('expires_at',new Date().toISOString()).order('created_at',{ascending:true});
  if(error)throw error;
  const items:any[]=[];
  for(const item of (data||[]) as any[]){
   let signedUrl:string|undefined;
   if(item.media_path){
    const {data:signed,error:signedError}=await supabase.storage.from('status-media').createSignedUrl(item.media_path,600);
    if(!signedError)signedUrl=signed?.signedUrl;
   }
   items.push({...item,signedUrl});
  }
  if(!items.length){setStatusViewerTarget(null);setAnnouncement('No status updates are currently available from '+chat.title+'. The person may not have shared a status with you, or the status may have expired.');return;}
  setStatusViewerItems(items);setAnnouncement('Status updates from '+chat.title+'. '+items.length+' update(s) available.');
 }catch(error:any){setStatusViewerTarget(null);setError('Status updates could not be loaded. They may be private or expired. '+(error?.message||''));}
 finally{setStatusViewerLoading(false);}
}
async function toggleContactBlock(){
 const chat=contactInfoTarget,peerId=contactInfoData?.id||chat?.other?.id;
 if(!supabase||!session||!chat||!peerId||contactInfoBusy)return;
 const nextBlocked=!contactInfoBlocked;
 if(nextBlocked&&!window.confirm('Block '+chat.title+'? They will not be able to exchange messages with you in this direct conversation.'))return;
 setContactInfoBusy(true);
 try{
  const result=nextBlocked
   ?await supabase.from('user_blocks').insert({blocker_id:session.user.id,blocked_user_id:peerId})
   :await supabase.from('user_blocks').delete().eq('blocker_id',session.user.id).eq('blocked_user_id',peerId);
  if(result.error)throw result.error;
  setContactInfoBlocked(nextBlocked);
  if(nextBlocked){setMessages([]);setAnnouncement(chat.title+' has been blocked. Direct messages are disabled.');}
  else{setAnnouncement(chat.title+' has been unblocked.');void loadMessages(chat);}
 }catch(error:any){setError('The contact block setting could not be changed: '+(error?.message||''));}
 finally{setContactInfoBusy(false);}
}
async function submitContactReport(){
 const chat=contactInfoTarget,peerId=contactInfoData?.id||chat?.other?.id;
 if(!supabase||!chat||!peerId||contactReportReason.trim().length<3||contactReportReason.trim().length>500||contactInfoBusy)return;
 setContactInfoBusy(true);
 try{
  const {error}=await supabase.rpc('report_user',{target_user_id:peerId,report_reason:contactReportReason.trim()});
  if(error)throw error;
  setContactReportOpen(false);setContactReportReason('');
  setAnnouncement('Your report about '+chat.title+' was submitted.');
 }catch(error:any){setError('Your report could not be submitted: '+(error?.message||''));}
 finally{setContactInfoBusy(false);}
}
function toggleFavoriteChat(chat:Chat){setFavoriteChatIds(current=>{const next=current.includes(chat.id)?current.filter(id=>id!==chat.id):[...current,chat.id];localStorage.setItem('vicpro-favorite-chats',JSON.stringify(next));setAnnouncement(next.includes(chat.id)?chat.title+' added to Favorites.':chat.title+' removed from Favorites.');return next;});}
function saveChatSettings(){localStorage.setItem('vicpro-enter-to-send',String(enterToSend));localStorage.setItem('vicpro-show-message-preview',String(showMessagePreview));localStorage.setItem('vicpro-disappearing-messages',String(disappearingMessagesEnabled));localStorage.setItem('vicpro-disappearing-hours',String(disappearingMessagesHours));setAnnouncement('Message settings saved on this device.');}
function chooseAssistantEmoji(emoji:string){setAssistantDraft(current=>current+emoji);setAssistantEmojiPicker(false);window.setTimeout(()=>assistantInputRef.current?.focus(),0);}
function focusAssistantMenuFirst(event:any){const details=event.currentTarget as HTMLDetailsElement;if(details.open)window.setTimeout(()=>details.querySelector<HTMLElement>('[data-menu-item="true"]:not(summary)')?.focus(),0);}
function assistantMenuKeyDown(event:any,index?:number){
 if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
 const group=(event.target as HTMLElement)?.closest?.('[data-keyboard-menu]') as HTMLElement|null;
 if(group&&event.currentTarget!==group)return;
 if(!group&&typeof index==='number'){
  const items=assistantMenuButtonRefs.current.filter(Boolean) as HTMLButtonElement[];
  if(!items.length)return;
  const next=event.key==='Home'?0:event.key==='End'?items.length-1:event.key==='ArrowDown'?(index+1)%items.length:(index-1+items.length)%items.length;
  event.preventDefault();items[next]?.focus();return;
 }
 if(!group)return;
 const items=Array.from(group.querySelectorAll<HTMLElement>(':scope > [data-menu-item="true"], :scope > details > summary[data-menu-item="true"]'));if(!items.length)return;
 const current=items.indexOf(document.activeElement as HTMLElement);let next=current;
 if(event.key==='Home')next=0;else if(event.key==='End')next=items.length-1;else if(event.key==='ArrowDown')next=current<0?0:Math.min(items.length-1,current+1);else next=current<0?0:Math.max(0,current-1);
 event.preventDefault();items[next]?.focus();
}
function navigateAssistantChat(direction:'previous'|'next'){
 const index=assistantChatsRef.current.findIndex(chat=>chat.id===activeAssistantChatId);if(index<0)return;
 const target=assistantChatsRef.current[direction==='previous'?index+1:index-1];if(target)openAssistantChat(target.id);
}
function toggleAssistantResponseFeedback(index:number,rating:'good'|'bad'){
 if(rating==='bad'){
  setBadFeedbackIndex(index);setBadFeedbackReason('');setBadFeedbackSuggestion('');
  setAnnouncement('Bad-response report opened. The first text box is required: explain why the answer was bad. Tab to the second text box to add an optional suggestion. Do not enter personal contact details.');
  window.setTimeout(()=>document.getElementById('assistant-bad-feedback-reason')?.focus(),100);
  return;
 }
 if(assistantFeedback[String(index)]===rating){const next={...assistantFeedback};delete next[String(index)];setAssistantFeedback(next);if(session?.user?.id&&activeAssistantChatId){try{localStorage.setItem('vicpro-assistant-feedback:'+session.user.id+':'+activeAssistantChatId,JSON.stringify(next));}catch{}}setAnnouncement('Response feedback removed.');return;}
 void saveAssistantFeedback(index,'good');
}
async function saveAssistantFeedback(index:number,rating:'good'|'bad',reason='',suggestion=''):Promise<boolean>{
 if(!supabase){setAnnouncement('The feedback service is not connected.');return false;}
 const {data,error:invokeError}=await supabase.functions.invoke('vicpro-admin',{body:{action:'feedback',rating,reason,suggestion}});
 if(invokeError||!data?.saved){let detail:any=null;try{detail=await (invokeError as any)?.context?.json?.();}catch{}setAnnouncement(detail?.error||'VicPro could not save your feedback. Please try again.');return false;}
 if(rating==='bad'){
  setAssistantResponseFeedback(index,'bad');
  setAnnouncement(data.message||'Your report was saved to the private VicPro AI Feedbacks inbox.');
 }else setAssistantResponseFeedback(index,rating);
 return true;
}
async function submitBadAssistantFeedback(){
 const index=badFeedbackIndex,reason=badFeedbackReason.trim(),suggestion=badFeedbackSuggestion.trim();
 if(index===null)return;
 if(reason.length<3){setAnnouncement('Please enter at least three characters explaining what was wrong.');return;}
 setFeedbackBusy(true);
 const saved=await saveAssistantFeedback(index,'bad',reason,suggestion);
 setFeedbackBusy(false);
 if(saved){setBadFeedbackIndex(null);setBadFeedbackReason('');setBadFeedbackSuggestion('');window.setTimeout(()=>document.getElementById('assistant-bad-feedback-open-'+index)?.focus(),80);}
}
async function loadAssistantFeedbackInbox(){
 if(!supabase||!isSuperAdmin){setAssistantFeedbackInboxError('The anonymous AI feedback inbox is available only to approved VicPro owners.');return;}
 setAssistantFeedbackInboxLoading(true);setAssistantFeedbackInboxError('');
 const {data,error:invokeError}=await supabase.functions.invoke('vicpro-admin',{body:{action:'list-ai-feedbacks'}});
 setAssistantFeedbackInboxLoading(false);
 if(invokeError||!Array.isArray(data?.feedback)){
  let detail:any=null;try{detail=await (invokeError as any)?.context?.json?.();}catch{}
  setAssistantFeedbackInboxError(detail?.error||data?.error||'VicPro could not load anonymous AI feedback. Please try again.');
  return;
 }
 setAssistantFeedbackInbox(data.feedback.map((item:any)=>({
  id:String(item.id),reason:String(item.reason||''),suggestion:String(item.suggestion||''),
  created_at:String(item.created_at),read_at:typeof item.read_at==='string'?item.read_at:null,
  can_reply:item.can_reply===true
 })));
 setAnnouncement('Loaded '+data.feedback.length+' AI feedback messages. Account contact details are not displayed in this inbox.');
}
function openAssistantFeedbackInbox(){
 if(!isSuperAdmin){setAnnouncement('AI Feedbacks is available only to approved VicPro owners.');return;}
 setTab('assistant-feedback-inbox');
 void loadAssistantFeedbackInbox();
 window.setTimeout(()=>document.getElementById('assistant-feedback-inbox-title')?.focus(),80);
}
function closeAssistantFeedbackInbox(){
 setTab('assistant-menu');setAnnouncement('AI Feedbacks closed. VicPro AI Assistant menu.');
 window.setTimeout(()=>assistantMenuButtonRefs.current[3]?.focus(),80);
}
async function markAssistantFeedbackRead(feedbackId:string){
 if(!supabase||!isSuperAdmin||!feedbackId||assistantFeedbackActionId)return;
 setAssistantFeedbackActionId(feedbackId);
 const {data,error:invokeError}=await supabase.functions.invoke('vicpro-admin',{body:{action:'mark-ai-feedback-read',feedback_id:feedbackId}});
 setAssistantFeedbackActionId(null);
 if(invokeError||!data?.saved){let detail:any=null;try{detail=await (invokeError as any)?.context?.json?.();}catch{}setAssistantFeedbackInboxError(detail?.error||data?.error||'This feedback could not be marked as read.');return;}
 setAssistantFeedbackInbox(rows=>rows.map(row=>row.id===feedbackId?{...row,read_at:data.feedback?.read_at||new Date().toISOString()}:row));
 setAnnouncement('AI feedback marked as read.');
}
function copyAssistantFeedback(item:{reason:string;suggestion:string}){
 const text=['Reason: '+item.reason,item.suggestion?'Suggestion: '+item.suggestion:''].filter(Boolean).join('\\n\\n');
 void copyAssistantResponse(text);
}
function readAssistantFeedback(item:{id:string;reason:string;suggestion:string}){
 const text=['A user reported a bad VicPro AI response.','Reason: '+item.reason,item.suggestion?'Suggested improvement: '+item.suggestion:''].filter(Boolean).join('\\n\\n');
 readAssistantAnswer(text,'assistant-feedback-'+item.id);
}
function openAssistantFeedbackReply(feedbackId:string,canReply:boolean){
 if(!canReply){setAnnouncement('This report was submitted before VicPro inbox acknowledgements were introduced. It cannot be replied to from here.');return;}
 setAssistantFeedbackReplyTo(feedbackId);setAssistantFeedbackReplyText('');
 window.setTimeout(()=>document.getElementById('assistant-feedback-reply-'+feedbackId)?.focus(),80);
}
async function sendAssistantFeedbackReply(feedbackId:string){
 const message=assistantFeedbackReplyText.trim();
 if(!supabase||!isSuperAdmin||!feedbackId||!message||assistantFeedbackReplyBusy)return;
 setAssistantFeedbackReplyBusy(true);setAssistantFeedbackActionId(feedbackId);
 const {data,error:invokeError}=await supabase.functions.invoke('vicpro-admin',{body:{action:'reply-ai-feedback',feedback_id:feedbackId,message}});
 setAssistantFeedbackReplyBusy(false);setAssistantFeedbackActionId(null);
 if(invokeError||!data?.sent){
  let detail:any=null;try{detail=await (invokeError as any)?.context?.json?.();}catch{}
  setAssistantFeedbackInboxError(detail?.error||data?.error||'VicPro could not send this reply to the user inbox.');
  setAnnouncement(detail?.error||data?.error||'The reply could not be sent.');
  return;
 }
 setAssistantFeedbackInbox(rows=>rows.map(row=>row.id===feedbackId?{...row,read_at:row.read_at||new Date().toISOString()}:row));
 setAssistantFeedbackReplyTo(null);setAssistantFeedbackReplyText('');
 setAnnouncement('Your reply was sent to the user’s VicPro message inbox.');
}
async function deleteAssistantFeedback(feedbackId:string){
 if(!supabase||!isSuperAdmin||!feedbackId||assistantFeedbackActionId)return;
 if(!window.confirm('Delete this single AI feedback message permanently? This does not delete the message already sent to the user’s VicPro inbox.'))return;
 setAssistantFeedbackActionId(feedbackId);
 const {data,error:invokeError}=await supabase.functions.invoke('vicpro-admin',{body:{action:'delete-ai-feedback',feedback_id:feedbackId}});
 setAssistantFeedbackActionId(null);
 if(invokeError||!data?.deleted){
  let detail:any=null;try{detail=await (invokeError as any)?.context?.json?.();}catch{}
  setAssistantFeedbackInboxError(detail?.error||data?.error||'This AI feedback message could not be deleted.');return;
 }
 setAssistantFeedbackInbox(rows=>rows.filter(row=>row.id!==feedbackId));
 if(assistantFeedbackReplyTo===feedbackId){setAssistantFeedbackReplyTo(null);setAssistantFeedbackReplyText('');}
 if(assistantReadingKey==='assistant-feedback-'+feedbackId)stopAssistantReadAloud(false);
 setAnnouncement('The selected AI feedback message has been deleted.');
}
async function deleteAllAssistantFeedbacks(){
 if(!supabase||!isSuperAdmin||assistantFeedbackActionId||!assistantFeedbackInbox.length)return;
 if(!window.confirm('Delete ALL AI feedback messages from the Super Admin inbox? This cannot be undone. Messages already delivered to users’ VicPro inboxes will not be deleted.'))return;
 setAssistantFeedbackActionId('all');
 const {data,error:invokeError}=await supabase.functions.invoke('vicpro-admin',{body:{action:'delete-all-ai-feedbacks'}});
 setAssistantFeedbackActionId(null);
 if(invokeError||!data?.deleted){
  let detail:any=null;try{detail=await (invokeError as any)?.context?.json?.();}catch{}
  setAssistantFeedbackInboxError(detail?.error||data?.error||'VicPro could not delete all AI feedback messages.');return;
 }
 setAssistantFeedbackInbox([]);setAssistantFeedbackReplyTo(null);setAssistantFeedbackReplyText('');
 if(assistantReadingKey?.startsWith('assistant-feedback-'))stopAssistantReadAloud(false);
 setAnnouncement('All AI feedback messages have been deleted from the Super Admin inbox.');
}

function openVicProSupportEmail(){
 const subject=encodeURIComponent('VicPro Phone — Support request');
 const body='Hello VicPro Support,\n\nI need help with VicPro Phone.\n\nPlease describe your question, complaint or suggestion here:\n\n';
 const url='mailto:victorbett225@gmail.com?cc=vicprophone%40outlook.com&subject='+subject+'&body='+encodeURIComponent(body);
 window.location.href=url;
 setAnnouncement('Opening your email application to contact both VicPro support addresses. Review your message and press Send in your email application.');
}
async function assistantAttachmentToVisualImage(file:File):Promise<string>{
 const objectUrl=URL.createObjectURL(file);
 try{
  let source:HTMLImageElement|HTMLVideoElement;
  if(file.type.startsWith('image/')){
   const image=new Image();image.decoding='async';image.src=objectUrl;
   await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(new Error('The selected image could not be opened.'));});
   source=image;
  }else if(file.type.startsWith('video/')){
   const video=document.createElement('video');video.preload='metadata';video.muted=true;video.playsInline=true;video.src=objectUrl;
   await new Promise<void>((resolve,reject)=>{video.onloadedmetadata=()=>resolve();video.onerror=()=>reject(new Error('The selected video could not be opened.'));});
   const seekTo=Number.isFinite(video.duration)&&video.duration>0?Math.min(video.duration/2,Math.max(0,video.duration-.1)):0;
   if(seekTo>0)await new Promise<void>((resolve,reject)=>{video.onseeked=()=>resolve();video.onerror=()=>reject(new Error('A preview frame could not be read from the video.'));video.currentTime=seekTo;});
   source=video;
  }else throw new Error('Choose an image or video for VicPro AI.');
  const width=source instanceof HTMLImageElement?source.naturalWidth:source.videoWidth;
  const height=source instanceof HTMLImageElement?source.naturalHeight:source.videoHeight;
  if(!width||!height)throw new Error('The selected media has no readable image frame.');
  const scale=Math.min(1,1280/width,1280/height),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
  const context=canvas.getContext('2d');if(!context)throw new Error('The browser could not prepare the media for AI analysis.');
  context.drawImage(source,0,0,canvas.width,canvas.height);
  const encoded=canvas.toDataURL('image/jpeg',.72);
  if(encoded.length>2400000)throw new Error('The image is too large to send for AI analysis. Choose a smaller image or video.');
  return encoded;
 }finally{URL.revokeObjectURL(objectUrl);}
}
async function sendAssistantMessage(contentOverride?:string,forceReadAloud=false,visualImageOverride?:string|null,visualModeOverride?:'camera'|'screen'|'live-camera',isLiveVisionUpdate=false){
 const selectedFile=assistantAttachmentFile;
 const rawContent=(contentOverride??assistantDraft).trim();
 const fileContext=selectedFile?(selectedFile.type.startsWith('video/')?'[Attached video: '+selectedFile.name+'. VicPro will analyse one representative frame from the middle of this clip, not the entire video.]':'[Attached image: '+selectedFile.name+']'):'';
 const content=[rawContent,fileContext].filter(Boolean).join('\n').trim();
 if(!content&&!visualImageOverride)return;
 const describerRequest=!!visualImageOverride||!!selectedFile||assistantScreenSharing||assistantLiveVisionActiveRef.current;
 if(describerRequest&&platformConfig?.feature_flags?.ai_describer===false){if(assistantLiveVisionActiveRef.current)void stopLiveVisionConversation(false);speakStatus('VicPro AI Describer is temporarily disabled by the administrator.');return;}
 if(!describerRequest&&platformConfig?.feature_flags?.ai_assistant===false){speakStatus('VicPro AI Assistant is temporarily disabled by the administrator.');return;}
 if(assistantBusy||assistantRequestInFlightRef.current){if(rawContent&&!isLiveVisionUpdate){assistantQueuedMessageRef.current={content:rawContent,forceReadAloud};setAnnouncement('Your question is queued while VicPro finishes the current response.');}return;}
 if(!supabase){speakStatus('The VicPro Assistant service is not connected.');return;}
 assistantRequestInFlightRef.current=true;setAssistantBusy(true);
 try{
  let visualImage=visualImageOverride||null;
  let visualMode:'camera'|'screen'|'live-camera'=visualModeOverride||'camera';
  if(!visualImage&&selectedFile)visualImage=await assistantAttachmentToVisualImage(selectedFile);
  if(!visualImage&&assistantLiveVisionActiveRef.current){visualImage=captureVisualFrame(describerCameraVideoRef.current);if(visualImage){visualMode='live-camera';assistantLiveVisionLastFrameSignatureRef.current=getLiveVisionFrameSignature(describerCameraVideoRef.current);assistantLiveVisionLastSentAtRef.current=Date.now();}else setAnnouncement('The camera is still starting. VicPro will answer without a camera image this time.');}
  if(!visualImage&&assistantScreenSharing){visualImage=captureVisualFrame(assistantScreenVideoRef.current);visualMode='screen';if(!visualImage)setAnnouncement('The shared screen is still connecting. VicPro will answer this voice turn without a screenshot; try again after the preview loads.');}
  const outgoing=[...assistantMessages.slice(-19),{role:'user' as const,content:content||'Please describe the attached image.'}].slice(-20);
  if(!isLiveVisionUpdate){setAssistantMessages(old=>[...old,{role:'user',content:content||'Please describe the attached image.'}]);setAssistantDraft('');setAssistantAttachmentFile(null);if(assistantFileInputRef.current)assistantFileInputRef.current.value='';}
  const generateFile=!visualImage&&assistantWantsFile(content);
  const explicitSearch=/\b(?:search (?:the )?web|search online|look up online|browse the web|find this online|web search)\b/i.test(content);
  const forceWebSearch=assistantForceWebSearch||explicitSearch;
  const webSearch=!visualImage&&(assistantAutoWebSearch||forceWebSearch);
  setAssistantForceWebSearch(false);
  const {data,error}=await supabase.functions.invoke('grok-assistant',{body:{messages:outgoing,generateFile,webSearch:webSearch&&!generateFile,forceWebSearch:forceWebSearch&&!generateFile,...(visualImage?{visualImage,visualMode}:{}),...(isLiveVisionUpdate?{isLiveVisionUpdate:true}:{})}});
  if(error){let detail:any=null;try{detail=await (error as any).context?.json?.();}catch{}if(detail?.usage)setAssistantQuotaSummary(detail.usage.remaining<0?'AI daily allowance is unlimited.':detail.usage.feature==='describer'?('AI Describer: '+detail.usage.remaining+' of '+detail.usage.daily_limit+' descriptions remaining today.'):('AI Assistant: '+detail.usage.remaining+' of '+detail.usage.daily_limit+' questions remaining today.'));throw new Error(detail?.error||error.message||'The Groq service could not respond.');}
  if(data?.error)throw new Error(data.error);
  if(data?.usage)setAssistantQuotaSummary(data.usage.remaining<0?'AI daily allowance is unlimited.':data.usage.feature==='describer'?('AI Describer: '+data.usage.remaining+' of '+data.usage.daily_limit+' descriptions remaining today.'):('AI Assistant: '+data.usage.remaining+' of '+data.usage.daily_limit+' questions remaining today.'));
  if(typeof data?.reply!=='string'||!data.reply.trim())throw new Error('Groq returned an empty answer. Please try again.');
  const replyText=data.reply.trim();
  if(isLiveVisionUpdate&&!assistantLiveVisionActiveRef.current)return;
  if(isLiveVisionUpdate&&/^\[NO_UPDATE\]$/i.test(replyText)){setAssistantLiveVisionStatus('Live Vision Conversation is active. No important change was detected in the latest camera view.');return;}
  if(visualMode==='live-camera'&&assistantLiveVisionActiveRef.current){assistantLiveVisionLastDescriptionRef.current=replyText.slice(0,1400);setAssistantLiveVisionStatus('Live Vision Conversation is active. The camera is compared on this device; a changed scene is sent only after the 20-second minimum gap.');}
  const artifact=normalizeAssistantArtifact(data.file);
  const audioRequested=/\b(?:audiobook|audio book|narration|narrate|spoken audio|spoken message|voice[- ]over|voice over|dj drop|podcast intro|audio file|read aloud to a file|with a voice)\b/i.test(rawContent)&&! /\b(?:song|music|music video|video)\b/i.test(rawContent);
  setAssistantMessages(old=>[...old,{role:'assistant',content:replyText,...(artifact?{artifact}:{}),...(audioRequested?{audioRequested:true}:{})}]);
  setAnnouncement(artifact?'VicPro AI has prepared a downloadable file.':'VicPro Assistant has replied.');
  assistantVoiceLastReplyRef.current=replyText;
  if(assistantAutoRead||forceReadAloud||assistantVoiceModeRef.current)readAssistantAnswer(replyText,isLiveVisionUpdate?'assistant-live-vision-'+Date.now():'assistant-message-'+(assistantMessages.length+1));
 }catch(error:any){
  const message=error?.message||'VicPro Assistant could not connect to Groq.';
  if(isLiveVisionUpdate&&!assistantLiveVisionActiveRef.current)return;
  if(isLiveVisionUpdate){
   if(/daily.{0,30}limit|describer.{0,30}limit|usage limit|temporarily (?:disabled|unavailable)/i.test(message)){stopLiveVisionConversation(false);setAnnouncement('Live Vision Conversation stopped because the AI Describer allowance or feature is unavailable. '+message);}
   else{setAssistantLiveVisionStatus('Live Vision Conversation is on, but the latest camera check failed. VicPro will try again at the next check.');setAnnouncement('The latest live camera check failed. '+message);}
  }else{
   setAssistantMessages(old=>[...old,{role:'assistant',content:'I could not answer that just now. '+message}]);
   assistantVoiceLastReplyRef.current='I could not answer that just now. '+message;
   if(assistantVoiceModeRef.current)readAssistantAnswer(assistantVoiceLastReplyRef.current,'assistant-error-'+Date.now());else speakStatus('VicPro Assistant could not reply. '+message);
  }
 }finally{setAssistantBusy(false);assistantRequestInFlightRef.current=false;const queued=assistantQueuedMessageRef.current;assistantQueuedMessageRef.current=null;if(queued)window.setTimeout(()=>void sendAssistantMessage(queued.content,queued.forceReadAloud),120);if(assistantVoiceModeRef.current&&!assistantRecognitionRef.current&&!assistantReadingKeyRef.current&&!assistantRequestInFlightRef.current)window.setTimeout(()=>{if(assistantVoiceModeRef.current&&!assistantRecognitionRef.current&&!assistantReadingKeyRef.current&&!assistantRequestInFlightRef.current)startAssistantVoiceModeRecognition();},350);}
}

function assistantChatListKey(userId:string){return 'vicpro-assistant-chats:'+userId;}
function assistantChatMessagesKey(userId:string,chatId:string){return 'vicpro-assistant-thread:'+userId+':'+chatId;}
function createNewAssistantChat(){
 const userId=session?.user?.id as string|undefined;if(!userId)return;
 stopAssistantReadAloud(false);setAssistantDraft('');setAssistantEmojiPicker(false);
 const chat:AssistantChatSummary={id:crypto.randomUUID(),title:'New AI chat',updatedAt:new Date().toISOString(),messageCount:0};
 const next=[chat,...assistantChatsRef.current];assistantChatsRef.current=next;setAssistantChats(next);
 try{localStorage.setItem(assistantChatListKey(userId),JSON.stringify(next));localStorage.setItem(assistantChatMessagesKey(userId,chat.id),'[]');localStorage.setItem('vicpro-assistant-feedback:'+userId+':'+chat.id,'{}');}catch{}
 setActiveAssistantChatId(chat.id);setAssistantMessages([]);setAssistantFeedback({});setAssistantLoadedFor(userId);setTab('assistant');
 setAnnouncement('New VicPro AI chat started.');window.setTimeout(()=>assistantInputRef.current?.focus(),80);
}
function openAssistantChat(chatId:string){
 const userId=session?.user?.id as string|undefined;if(!userId||!chatId||chatId===activeAssistantChatId)return;
 const chat=assistantChatsRef.current.find(item=>item.id===chatId);if(!chat)return;
 stopAssistantReadAloud(false);setAssistantDraft('');setAssistantEmojiPicker(false);
 try{
  const saved=JSON.parse(localStorage.getItem(assistantChatMessagesKey(userId,chatId))||'[]');
  const feedback=JSON.parse(localStorage.getItem('vicpro-assistant-feedback:'+userId+':'+chatId)||'{}');
  setAssistantMessages(Array.isArray(saved)?saved.filter((item:any)=>item&&['user','assistant'].includes(item.role)&&typeof item.content==='string').slice(-40):[]);
  setAssistantFeedback(feedback&&typeof feedback==='object'?feedback:{});
 }catch{setAssistantMessages([]);setAssistantFeedback({});}
 setActiveAssistantChatId(chatId);setAnnouncement('Opened AI chat: '+chat.title+'.');window.setTimeout(()=>assistantInputRef.current?.focus(),80);
}
function deleteCurrentAssistantChat(){
 const userId=session?.user?.id as string|undefined;if(!userId||!activeAssistantChatId||assistantBusy)return;
 const current=assistantChatsRef.current.find(item=>item.id===activeAssistantChatId);
 if(!window.confirm('Delete only this AI chat, '+(current?.title||'New AI chat')+'? Your other AI chats will remain.')){setAnnouncement('Chat deletion cancelled.');return;}
 stopAssistantReadAloud(false);
 try{localStorage.removeItem(assistantChatMessagesKey(userId,activeAssistantChatId));localStorage.removeItem('vicpro-assistant-feedback:'+userId+':'+activeAssistantChatId);}catch{}
 const next=assistantChatsRef.current.filter(item=>item.id!==activeAssistantChatId);
 if(next.length){
  assistantChatsRef.current=next;setAssistantChats(next);localStorage.setItem(assistantChatListKey(userId),JSON.stringify(next));
  const selected=next[0];let saved:AssistantMessage[]=[];let feedback:Record<string,'good'|'bad'>={};
  try{saved=JSON.parse(localStorage.getItem(assistantChatMessagesKey(userId,selected.id))||'[]');feedback=JSON.parse(localStorage.getItem('vicpro-assistant-feedback:'+userId+':'+selected.id)||'{}');}catch{}
  setActiveAssistantChatId(selected.id);setAssistantMessages(Array.isArray(saved)?saved:[]);setAssistantFeedback(feedback||{});
  setAnnouncement('This AI chat was deleted. Opened '+selected.title+'.');
 }else{
  assistantChatsRef.current=[];setAssistantChats([]);setActiveAssistantChatId(null);setAssistantMessages([]);setAssistantFeedback({});
  createNewAssistantChat();setAnnouncement('This AI chat was deleted. A new empty chat is ready.');
 }
}
function deleteAllAssistantChats(){
 const userId=session?.user?.id as string|undefined;if(!userId||assistantBusy)return;
 if(!window.confirm('Delete all saved VicPro AI chats from this device? This cannot be undone.')){setAnnouncement('Delete all chats cancelled.');return;}
 stopAssistantReadAloud(false);
 try{
  assistantChatsRef.current.forEach(chat=>{localStorage.removeItem(assistantChatMessagesKey(userId,chat.id));localStorage.removeItem('vicpro-assistant-feedback:'+userId+':'+chat.id);});
  localStorage.removeItem('vicpro-assistant-messages:'+userId);
 }catch{}
 assistantChatsRef.current=[];setAssistantChats([]);setActiveAssistantChatId(null);setAssistantMessages([]);setAssistantFeedback({});
 createNewAssistantChat();setAnnouncement('All saved AI chats were deleted. A new empty chat is ready.');
}
function clearAssistantData(){
 const userId=session?.user?.id as string|undefined;if(!userId||assistantBusy)return;
 if(!window.confirm("Delete this account's VicPro AI chats and response feedback? Your selected voices and Assistant preferences will be kept. Other VicPro accounts and their data will not be changed. Ordinary VicPro messages and your account will remain.")){setAnnouncement('Delete data cancelled.');return;}
 stopAssistantVoiceMode();assistantDictationCancelledRef.current=true;assistantRecognitionRef.current?.stop?.();assistantRecognitionRef.current=null;setAssistantListening(false);stopAssistantReadAloud(false);
 try{
  const chatPrefix='vicpro-assistant-thread:'+userId+':';const feedbackPrefix='vicpro-assistant-feedback:'+userId+':';
  for(const storageKey of Object.keys(localStorage)){if(storageKey===assistantChatListKey(userId)||storageKey==='vicpro-assistant-messages:'+userId||storageKey.startsWith('vicpro-assistant-messages:'+userId+':')||storageKey.startsWith(chatPrefix)||storageKey.startsWith(feedbackPrefix))localStorage.removeItem(storageKey);}
 }catch{setAnnouncement('Some assistant chat history could not be removed from this device.');}
 assistantChatsRef.current=[];setAssistantChats([]);setActiveAssistantChatId(null);setAssistantMessages([]);setAssistantFeedback({});setAssistantDraft('');setAssistantForceWebSearch(false);
 createNewAssistantChat();setAnnouncement('VicPro AI chat history and response feedback for this account were deleted. Your selected voices and Assistant preferences were kept. Other accounts were not changed.');
}
function setAssistantResponseFeedback(index:number,rating:'good'|'bad'){
 const next={...assistantFeedback,[String(index)]:rating};setAssistantFeedback(next);
 if(session?.user?.id&&activeAssistantChatId){try{localStorage.setItem('vicpro-assistant-feedback:'+session.user.id+':'+activeAssistantChatId,JSON.stringify(next));}catch{}}
 setAnnouncement(rating==='good'?'Thank you for the response. You marked this answer as helpful.':'Thank you for explaining what was wrong. Your feedback has been recorded.');
}
async function copyAssistantResponse(text:string){
 try{
  if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(text);
  else{
   const field=document.createElement('textarea');field.value=text;field.setAttribute('readonly','');field.style.position='fixed';field.style.opacity='0';document.body.appendChild(field);field.select();
   const copied=document.execCommand('copy');field.remove();if(!copied)throw new Error('Clipboard access is unavailable.');
  }
  setAnnouncement('AI response copied to the clipboard.');
 }catch{setAnnouncement('The response could not be copied. Check clipboard permission and try again.');}
}
async function downloadAssistantMessage(item:AssistantMessage,index:number){
 if(item.audioRequested){
  const detectedLanguage=detectAssistantSpeechLanguage(item.content,language);
  const selectedId=selectedAssistantVoices[detectedLanguage]||selectedAssistantVoices[assistantVoiceLanguageFilter]||'';
  if(!selectedId.startsWith('edge:')&&!selectedId.startsWith('google:')&&!selectedId.startsWith('azure:')){
   setAnnouncement('To create a spoken audio file, open VicPro AI Assistant settings, refresh the online voice catalogue and select an online neural voice for the language of the text.');
   return;
  }
  const googleVoice=selectedId.startsWith('google:'),azureVoice=selectedId.startsWith('azure:'),voiceId=selectedId.replace(/^(?:edge|google|azure):/,'');setAnnouncement('Preparing your spoken audio file with the selected online voice.');
  try{
   const sourceText=item.artifact?.content||item.content;
   const segments:string[]=[];let cursor=0;
   while(cursor<sourceText.length){
    let end=Math.min(cursor+2800,sourceText.length);
    if(end<sourceText.length){const boundary=sourceText.lastIndexOf(' ',end);if(boundary>cursor+1500)end=boundary;}
    const segment=sourceText.slice(cursor,end).trim();if(segment)segments.push(segment);
    cursor=end;while(cursor<sourceText.length&&/\\s/.test(sourceText[cursor]))cursor++;
   }
   const audioParts:Blob[]=[];
   for(let part=0;part<segments.length;part++){
    const response=await requestAssistantOnlineVoice('synthesize',{text:segments[part],voice:voiceId,provider:googleVoice?'google-cloud':azureVoice?'microsoft-azure':'microsoft-edge'});
    audioParts.push(await response.blob());
    setAnnouncement('Generating spoken audio. Part '+(part+1)+' of '+segments.length+' is ready.');
   }
   const mp3=new Blob(audioParts,{type:'audio/mpeg'});
   if(!mp3.size)throw new Error('The online voice service returned no audio.');
   const objectUrl=URL.createObjectURL(mp3);const link=document.createElement('a');
   const chat=assistantChatsRef.current.find(entry=>entry.id===activeAssistantChatId);
   const base=(chat?.title||'vicpro-ai-audio').normalize('NFKD').replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-|-$/g,'').slice(0,48)||'vicpro-ai-audio';
   link.href=objectUrl;link.download=base+'-audio-'+(index+1)+'.mp3';document.body.appendChild(link);link.click();link.remove();
   window.setTimeout(()=>URL.revokeObjectURL(objectUrl),2000);
   setAnnouncement('Your spoken audio file has been generated. The MP3 download has started.');
  }catch(error:any){setAnnouncement('The spoken audio file could not be generated. '+(error?.message||'Check your connection and try again.'));}
  return;
 }
 if(item.artifact){downloadAssistantArtifact(item.artifact,index);return;}
 downloadAssistantResponse(item.content,index,'txt');
}
function downloadAssistantResponse(text:string,index:number,format:'txt'|'pdf'){
 const chat=assistantChatsRef.current.find(item=>item.id===activeAssistantChatId);
 const safeName=(chat?.title||'vicpro-ai-chat').normalize('NFKD').replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-|-$/g,'').slice(0,36)||'vicpro-ai-chat';
 const fileName=safeName+'-response-'+(index+1);
 try{
  if(format==='txt'){
   const blob=new Blob([text],{type:'text/plain;charset=utf-8'});const url=URL.createObjectURL(blob);
   const link=document.createElement('a');link.href=url;link.download=fileName+'.txt';document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }else{
   const doc=new jsPDF({orientation:'portrait',unit:'mm',format:'a4'});
   const margin=16,lineHeight=6,pageHeight=doc.internal.pageSize.getHeight(),pageWidth=doc.internal.pageSize.getWidth();
   doc.setFont('helvetica','bold');doc.setFontSize(15);doc.text('VicPro AI Assistant',margin,20);
   doc.setFont('helvetica','normal');doc.setFontSize(10);
   const lines=doc.splitTextToSize(text,pageWidth-margin*2);let y=30;
   for(const line of lines){if(y>pageHeight-margin){doc.addPage();y=18;}doc.text(String(line),margin,y);y+=lineHeight;}
   doc.save(fileName+'.pdf');
  }
  setAnnouncement('AI response download started as '+format.toUpperCase()+'.');
 }catch{setAnnouncement('The AI response file could not be created on this device.');}
}
function downloadAssistantArtifact(artifact:AssistantArtifact,index:number){
 const safeName=artifact.fileName.replace(/[\\/:*?"<>|]/g,'-').slice(0,100)||'vicpro-ai-file.'+artifact.format;
 try{
  if(artifact.format==='pdf'){const doc=new jsPDF({orientation:'portrait',unit:'mm',format:'a4'});const margin=16,lineHeight=6,pageHeight=doc.internal.pageSize.getHeight(),pageWidth=doc.internal.pageSize.getWidth();doc.setFont('helvetica','bold');doc.setFontSize(15);doc.text('VicPro AI Assistant',margin,20);doc.setFont('helvetica','normal');doc.setFontSize(10);const lines=doc.splitTextToSize(artifact.content,pageWidth-margin*2);let y=30;for(const line of lines){if(y>pageHeight-margin){doc.addPage();y=18;}doc.text(String(line),margin,y);y+=lineHeight;}doc.save(safeName.toLowerCase().endsWith('.pdf')?safeName:safeName+'.pdf');}
  else{const mime:Record<string,string>={txt:'text/plain;charset=utf-8',md:'text/markdown;charset=utf-8',csv:'text/csv;charset=utf-8',json:'application/json;charset=utf-8',html:'text/html;charset=utf-8'};const blob=new Blob([artifact.content],{type:mime[artifact.format]||mime.txt});const objectUrl=URL.createObjectURL(blob);const link=document.createElement('a');link.href=objectUrl;link.download=safeName;document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(objectUrl),1500);}
  setAnnouncement('Generated file download started: '+safeName+'.');
 }catch{setAnnouncement('The generated AI file could not be downloaded on this device.');}
}
async function installVicPro(){
  const standalone=window.matchMedia('(display-mode: standalone)').matches||Boolean((navigator as any).standalone);
  if(standalone){speakStatus('VicPro Phone is already installed on this device.');return;}
  if(installPrompt&&typeof installPrompt.prompt==='function'){
   const promptEvent=installPrompt;setInstallPrompt(null);
   await promptEvent.prompt();
   const choice=await promptEvent.userChoice;
   speakStatus(choice?.outcome==='accepted'?'VicPro Phone installation was accepted. Follow the device prompt to finish.':'VicPro Phone installation was cancelled.');
   return;
  }
  speakStatus('To install VicPro Phone on Android, open the browser menu and choose Install app or Add to Home screen.');
 }
 function openPanel(nextTab:string){
  panelReturnRef.current.push({tab,active,inboxView});setTab(nextTab);setShowShortcuts(false);
  setAnnouncement(nextTab==='profile'?'Profile panel opened.':nextTab==='settings'?'Account and System Settings opened.':nextTab==='notifications'?'Notification Settings opened.':nextTab==='groups'?'Group menu opened.':'Panel opened.');
 }
 function closePanel(){
  stopSoundPreview(false);const previous=panelReturnRef.current.pop()||null;
  setTab(previous?.tab||'home');setActive(previous?.active||null);setInboxView(previous?.inboxView||'all');setDeleteConfirmation('');
  setAnnouncement('Panel closed. Returned to the previous VicPro screen.');
  window.setTimeout(()=>document.getElementById('main-content')?.focus(),80);
 }
 async function deleteMyAccount(){
  if(!supabase||!session||deleteConfirmation!=='DELETE'||deletingAccount)return;
  setDeletingAccount(true);setError('');setAnnouncement('');
  try{
   const {data,error:deleteError}=await supabase.functions.invoke('delete-account',{body:{}});
   if(deleteError)throw deleteError;if(data?.error)throw new Error(data.error);
   try{await supabase.auth.signOut({scope:'local'});}catch{}
   setSession(null);setProfile(null);setActive(null);setMessages([]);setChats([]);setTab('home');setDeleteConfirmation('');
   setAnnouncement('Your VicPro account has been deleted. You can create a new account or sign in with another account.');
  }catch(e:any){const message=e?.message||'Your account could not be deleted.';setError(message);setAnnouncement(message);}
  finally{setDeletingAccount(false);}
 }
 function getDisappearingMessagePayload(){
  if(!disappearingMessagesEnabled)return {};
  return {expires_at:new Date(Date.now()+Math.max(1,disappearingMessagesHours)*60*60*1000).toISOString()};
 }
 async function saveProfileName(){
 if(!supabase||!session)return;
 const displayName=profileNameDraft.trim();
 if(displayName.length<2||displayName.length>60){speakStatus('Your display name must contain between 2 and 60 characters.');return;}
 setBusy(true);setError('');
 try{
  const {error}=await supabase.from('profiles').update({display_name:displayName}).eq('id',session.user.id);
  if(error)throw error;
  setProfile(old=>old?{...old,display_name:displayName}:old);
  setProfileNameDraft(displayName);
  setAnnouncement('Your profile name has been updated.');
  speakStatus('Your profile name has been updated.');
 }catch(error:any){
  const message=error?.message||'Your profile name could not be updated.';
  setError(message);speakStatus(message);
 }finally{setBusy(false);}
}
function toggleNotificationMute(){
 const next=!notificationsMuted;
 setNotificationsMuted(next);
 localStorage.setItem('vicpro-notifications-muted',String(next));
 if(next)stopRingtone();
 const message=next?'VicPro notifications muted. Message sounds, system banners and call ringtones are silenced.':'VicPro notifications unmuted.';
 setAnnouncement(message);speakStatus(message);
}
function toggleSpokenFeedback(){
 const next=!spokenFeedback;setSpokenFeedback(next);localStorage.setItem('vicpro-spoken-feedback',String(next));
 if(next)setAnnouncement('Call status voice guidance enabled. It announces only when a call contact is online, offline or unavailable. NVDA continues to read the app controls and screen content.');
 else{if(assistantSpeechStatus==='idle'){try{window.speechSynthesis.cancel();}catch{}}setAnnouncement('Call status voice guidance disabled. NVDA continues to read the app controls and screen content.');}
}
async function logout(){
 stopVoiceRecording(true);
 const hadCall=!!(call||incoming||callPeer.current||pc.current||localStream.current);
 if(hadCall)endCall(true,'Call ended because you signed out.','ended');else callGenerationRef.current+=1;
 if(supabase&&session?.user?.id){const staleTime=new Date(Date.now()-120000).toISOString();const {error}=await supabase.from('user_presence').upsert({user_id:session.user.id,last_seen_at:staleTime},{onConflict:'user_id'});if(error)speakStatus('Your session is ending, but the online status could not be cleared immediately. It will expire automatically.');}await supabase?.auth.signOut({scope:'local'});setSession(null);setProfile(null);setActive(null);setChats([]);setMessages([]);setIdentity('');setPassword('');setConfirmPassword('');setOtp('');setOtpSent(false);setDisplayName('');setAuthRecoveryStep(null);setRecoveryLinkSent(false);setRecoveryPassword('');setRecoveryConfirmPassword('');setShowPassword(false);setShowConfirmPassword(false);setMode('login');setAuthMode('password');setAuthNotice('');setError('');localStorage.removeItem('vicpro-saved-email');localStorage.removeItem('vicpro-last-login');setAnnouncement('You are signed out. Your email, phone or VicPro ID and password fields have been cleared.');}
 useEffect(()=>{if(!session||!supabase||!active?.other?.id){setPeerOnline(null);return;}let disposed=false;const targetId=active.other.id;const checkPeerStatus=async()=>{const {data,error}=await supabase.rpc('is_user_reachable',{target_user_id:targetId});if(!disposed)setPeerOnline(error?null:Boolean(data));};void checkPeerStatus();const statusTimer=window.setInterval(()=>void checkPeerStatus(),20000);return()=>{disposed=true;window.clearInterval(statusTimer);};},[session?.user?.id,active?.other?.id]);
useEffect(()=>{if(!session||!supabase)return;let closed=false;const beat=async()=>{if(closed)return;const {error}=await supabase.from('user_presence').upsert({user_id:session.user.id,last_seen_at:new Date().toISOString()},{onConflict:'user_id'});if(error)setAnnouncement('Online status update failed; calls may show you as offline.');};void beat();const timer=window.setInterval(()=>void beat(),20000);const onVisible=()=>{if(document.visibilityState==='visible')void beat();};document.addEventListener('visibilitychange',onVisible);return()=>{closed=true;window.clearInterval(timer);document.removeEventListener('visibilitychange',onVisible);};},[session?.user?.id]);
const filtered=useMemo(()=>chats.filter(c=>(c.title+' '+(c.last_message||'')).toLowerCase().includes(query.toLowerCase())&&(inboxView==='unread'?(c.unread||0)>0:inboxView==='favorites'?favoriteChatIds.includes(c.id):inboxView==='groups'?!!c.is_group:true)),[chats,query,inboxView,favoriteChatIds]);
 
 const newChatSuggestions=useMemo<any[]>(()=>{const term=query.trim().toLowerCase();if(!term)return[];const rows:any[]=[];const seen=new Set<string>();savedContacts.filter(person=>[person.display_name,person.email||'',person.phone||'',person.vicpro_id||''].some(value=>value.toLowerCase().includes(term))).forEach(person=>{if(seen.has(person.id))return;seen.add(person.id);rows.push({kind:'saved',id:person.id,label:person.display_name,detail:person.vicpro_id||person.email||person.phone||'Saved VicPro contact',person});});addressBookContacts.filter(entry=>[entry.display_name,entry.email||'',entry.phone||''].some(value=>value.toLowerCase().includes(term))).forEach(entry=>{const id=entry.linked_user_id||'address:'+entry.id;if(seen.has(id))return;seen.add(id);rows.push({kind:'address',id,label:entry.display_name,detail:entry.email||entry.phone||'Saved address-book contact',entry});});contacts.filter(person=>[person.display_name,person.email||'',person.phone||'',person.vicpro_id||''].some(value=>value.toLowerCase().includes(term))).forEach(person=>{if(seen.has(person.id))return;seen.add(person.id);rows.push({kind:'saved',id:person.id,label:person.display_name,detail:person.vicpro_id||person.email||person.phone||'VicPro contact',person});});return rows.slice(0,12);},[query,savedContacts,addressBookContacts,contacts]);
 const filteredReactionEmojis=useMemo(()=>allReactionEmojis.filter(item=>!reactionSearch||item.name.toLowerCase().includes(reactionSearch.toLowerCase())||item.emoji.includes(reactionSearch)).slice(0,180),[reactionSearch]);
 const unreadTotal=useMemo(()=>chats.reduce((sum,c)=>sum+(c.unread||0),0),[chats]);
 const missedCallTotal=useMemo(()=>callHistory.filter(record=>record.status==='missed'&&record.callee_id===session?.user?.id).length,[callHistory,session?.user?.id]);
 if(!configured)return <main className="setup" id="main-content"><div className="brand"><div className="brand-icon"><Phone/></div><span>VicPro <b>Phone</b></span></div><div className="setup-card"><ShieldCheck size={36}/><h1>Your private communication space</h1><p>The Windows app is ready for its online service connection. A Supabase project is needed to securely manage accounts, contacts, messages and call signaling.</p><strong>Next setup step</strong><p>Open <code>docs/SETUP.md</code> in the project repository and follow the short setup guide. Then add the two environment values and rebuild.</p><div className="config-line">VITE_SUPABASE_URL<br/>VITE_SUPABASE_ANON_KEY</div><small>No passwords or secret service keys should be placed in the app.</small></div></main>;
 if(!authInitialised)return <main className="auth-screen app-auth-loading" id="main-content" role="status" aria-live="polite"><div className="brand"><div className="brand-icon"><Phone/></div><span>VicPro <b>Phone</b></span></div><h1>Checking your VicPro sign-in</h1><p>Please wait while the app checks whether you are already signed in. The sign-in screen or your messages will open automatically.</p></main>;
 if(session&&!suspensionCheckComplete)return <main className="auth-screen app-auth-loading" id="main-content" role="status" aria-live="polite"><div className="brand"><div className="brand-icon"><Phone/></div><span>VicPro <b>Phone</b></span></div><h1>Checking account safety</h1><p>VicPro is checking whether this account has an active suspension before opening messages.</p></main>;
 if(activeSuspension)return <main className="auth-screen suspension-screen" id="main-content" tabIndex={-1}><div className="brand"><div className="brand-icon"><ShieldCheck/></div><span>VicPro <b>Phone</b></span></div><section className="auth-card suspension-card" aria-labelledby="suspension-title"><h1 id="suspension-title">{activeSuspension.is_permanent?'VicPro account banned':'VicPro account suspended'}</h1><p>{activeSuspension.is_permanent?'Your account has been permanently banned by a VicPro administrator.':'Your account has been suspended. You cannot send messages or open your VicPro conversations during this period.'}</p><div className="suspension-detail"><b>Reason</b><p>{activeSuspension.reason||'VicPro community-safety rules'}</p>{activeSuspension.category&&<p><b>Category:</b> {activeSuspension.category}</p>}{activeSuspension.detail&&<p>{activeSuspension.detail}</p>}<p><b>Duration:</b> {activeSuspension.is_permanent?'Permanent':activeSuspension.expires_at?'Until '+new Date(activeSuspension.expires_at).toLocaleString('en-KE',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Nairobi'})+' (Kenya time)':'One day'}</p></div>{activeSuspension.appealStatus==='pending'?<div className="vicpro-admin-note"><b>Appeal received</b><p>{activeSuspension.appealMessage||'Your appeal has been received and is waiting for review by the VicPro Super Admin team.'}</p><p>A confirmation email will be sent to your registered email address when email delivery is configured. You can return and try signing in again after the Admin team reviews it.</p></div>:activeSuspension.appealToken?<form onSubmit={event=>{event.preventDefault();void submitSuspensionAppeal();}}><label htmlFor="suspension-appeal-text">Appeal this suspension</label><p>Explain what happened and why you believe the suspension should be removed. The appeal will be sent to the separate Super Admin Messages inbox, not to your normal chats.</p><textarea id="suspension-appeal-text" rows={5} maxLength={4000} minLength={10} required value={suspensionAppealDraft} onChange={event=>setSuspensionAppealDraft(event.target.value)} placeholder="Write your appeal here (at least 10 characters)."/><button type="submit" className="primary" disabled={suspensionAppealBusy||suspensionAppealDraft.trim().length<10}>{suspensionAppealBusy?'Submitting appeal…':'Submit appeal'}</button></form>:<p role="status">Your suspension appeal has already been received. Please try signing in again after the Super Admin team reviews it.</p>}<button type="button" className="secondary-action" onClick={returnToSuspendedSignIn}>Return to sign-in / Check my account again</button><p className="muted">VicPro Support: <a href="mailto:victorbett225@gmail.com">victorbett225@gmail.com</a> or <a href="mailto:vicprophone@outlook.com">vicprophone@outlook.com</a>.</p></section></main>;
 if(!session||authRecoveryStep)return <><a className="skip-link" href={authRecoveryStep==='email'?'#recovery-email':authRecoveryStep==='password'?'#recovery-new-password':mode==='login'?'#account-identity':'#display-name'}>{t('skipContent')}</a><main className="auth-screen" id="auth-main" tabIndex={-1}><div className="brand"><div className="brand-icon"><Phone/></div><span>VicPro <b>Phone</b></span></div><section className="auth-language-panel" aria-labelledby="select-language-title"><h1 id="select-language-title">{t('selectLanguage')}</h1><label htmlFor="auth-language">{t('chooseLanguage')}</label><select id="auth-language" value={language} onChange={event=>setLanguage(event.target.value)}><option value="en">English</option><option value="sw">Kiswahili</option><option value="fr">Français</option><option value="es">Español</option><option value="de">Deutsch</option><option value="nl">Nederlands</option><option value="fi">Suomi (Finnish)</option></select></section><section className="vicpro-owner-overview" aria-labelledby="vicpro-owner-overview-title"><div className="eyebrow">{t('aboutApp')}</div><h2 id="vicpro-owner-overview-title">{t('ownerHeading')}</h2><p>{t('ownerDescription')}</p><p className="muted">{t('ownerNote')}</p><section className="vicpro-support-link" aria-labelledby="auth-contact-support-title"><h3 id="auth-contact-support-title">{t('supportTitle')}</h3><p>{t('supportInstruction')} <a href="mailto:victorbett225@gmail.com?subject=VicPro%20Phone%20Support">victorbett225@gmail.com</a> {t('or')} <a href="mailto:vicprophone@outlook.com?subject=VicPro%20Phone%20Support">vicprophone@outlook.com</a>.</p><p className="muted">{t('supportAutomaticNote')}</p></section></section><div className="auth-card"><div className="auth-mark"><MessageCircle/></div><h2>{t('account')}</h2><p>{t('description')}</p>{authRecoveryStep==='email'?<>
 <h3>{t('recoveryTitle')}</h3><p>{t('recoveryIntro')}</p>
 <label htmlFor="recovery-email">{t('emailLabel')}</label><input id="recovery-email" aria-label={t('emailLabel')} autoFocus type="email" autoComplete="email" placeholder="you@example.com" value={identity} onChange={event=>setIdentity(event.target.value)} onKeyDown={event=>{if(event.key==='Enter')void sendPasswordRecoveryCode();}}/>
 <button type="button" className="primary full" disabled={busy||!identity.trim()} onClick={()=>void sendPasswordRecoveryCode()}>{busy?t('pleaseWait'):t('sendReset')}</button>{recoveryLinkSent&&<p role="status" aria-live="polite">{t('resetSent')}</p>}<button type="button" className="text-button" disabled={busy} onClick={()=>{setAuthRecoveryStep(null);setRecoveryLinkSent(false);setError('');setAuthNotice('');}}>{t('backSignIn')}</button>
 </>:authRecoveryStep==='password'?<><h3>{t('newPasswordTitle')}</h3><p>{t('newPasswordIntro')}</p>
 <label htmlFor="recovery-new-password">{t('newPasswordLabel')}</label><input id="recovery-new-password" aria-label={t('newPasswordLabel')} autoFocus type={showRecoveryPassword?'text':'password'} autoComplete="new-password" placeholder={t('newPasswordLabel')} value={recoveryPassword} onChange={event=>setRecoveryPassword(event.target.value)}/><label className="password-visibility"><input type="checkbox" checked={showRecoveryPassword} onChange={event=>setShowRecoveryPassword(event.target.checked)}/> {t('showPassword')}</label><small>{t('passwordRule')}</small>
 <label htmlFor="recovery-confirm-password">{t('confirmNewPassword')}</label><input id="recovery-confirm-password" aria-label={t('confirmNewPassword')} type={showRecoveryConfirmPassword?'text':'password'} autoComplete="new-password" placeholder={t('confirmNewPassword')} value={recoveryConfirmPassword} onChange={event=>setRecoveryConfirmPassword(event.target.value)} onKeyDown={event=>{if(event.key==='Enter')void saveRecoveredPassword();}}/><label className="password-visibility"><input type="checkbox" checked={showRecoveryConfirmPassword} onChange={event=>setShowRecoveryConfirmPassword(event.target.checked)}/> {t('showPassword')}</label>
 <button type="button" className="primary full" disabled={busy||!recoveryPassword||!recoveryConfirmPassword} onClick={()=>void saveRecoveredPassword()}>{busy?t('pleaseWait'):t('saveNewPassword')}</button>
</>:mode==='login'?<><h3>{t('signInHeading')}</h3><label htmlFor="account-identity">{t('identityAny')}</label><input id="account-identity" aria-label={t('identityAny')} autoFocus type="text" name="vicpro-login-identity" autoComplete="off" placeholder={t('identityAny')} value={identity} onChange={event=>setIdentity(event.target.value)}/><small className="muted sign-in-identity-help">{t('identityHelp')}</small><label htmlFor="account-password">{t('password')}</label><input id="account-password" aria-label={t('password')} type={showPassword?'text':'password'} name="vicpro-login-password" autoComplete="off" placeholder={t('password')} value={password} onChange={event=>setPassword(event.target.value)}/><label className="password-visibility"><input type="checkbox" checked={showPassword} onChange={event=>setShowPassword(event.target.checked)}/> {t('showPassword')}</label><button type="button" className="primary full" disabled={busy||!identity.trim()||!password} onClick={auth}>{busy?t('pleaseWait'):t('signIn')}</button><button type="button" className="text-button" disabled={busy} onClick={()=>{setAuthRecoveryStep('email');setRecoveryLinkSent(false);setRecoveryPassword('');setRecoveryConfirmPassword('');setError('');setAuthNotice('');}}>{t('forgotPassword')}</button><button type="button" className="guest-button" disabled={busy} onClick={()=>{setMode('signup');setAuthMode('password');setError('');setAuthNotice('');setDisplayName('');setIdentity('');setPassword('');setConfirmPassword('');}}>{t('createAccount')}</button><div className="auth-social" role="group" aria-label={t('googleSignInLabel')}><button type="button" disabled={busy} onClick={()=>void signInWithProvider('google')}>{t('continueGoogle')}</button></div><div className="auth-downloads" role="group" aria-label={t('downloadHeading')}><b>{t('downloadHeading')}</b><a href="https://github.com/victorbett225-ai/victorkiplagat937-art-Vicpro-Phone/releases/latest/download/VicPro-Phone-Setup.exe">{t('downloadPc')}</a><a href="https://github.com/victorbett225-ai/victorkiplagat937-art-Vicpro-Phone/releases/latest/download/VicPro-Phone-Android.apk">{t('downloadAndroid')}</a><small>{t('androidDownloadNote')}</small></div><small>{t('phoneHint')}</small></>:<><h3>{t('createHeading')}</h3><p>{t('createDescription')}</p><label htmlFor="display-name">{t('yourName')}</label><input id="display-name" aria-label={t('yourName')} autoFocus autoComplete="name" placeholder={t('yourName')} value={displayName} onChange={event=>setDisplayName(event.target.value)}/><label htmlFor="account-identity">{t('emailAddress')}</label><input id="account-identity" aria-label={t('emailAddress')} type="email" autoComplete="email" placeholder="you@example.com" value={identity} onChange={event=>setIdentity(event.target.value)}/><label htmlFor="account-password">{t('newPassword')}</label><input id="account-password" aria-label={t('newPassword')} type={showPassword?'text':'password'} autoComplete="new-password" placeholder={t('newPassword')} value={password} onChange={event=>setPassword(event.target.value)}/><label className="password-visibility"><input type="checkbox" checked={showPassword} onChange={event=>setShowPassword(event.target.checked)}/> {t('showPassword')}</label><small>{t('passwordRule')}</small><label htmlFor="confirm-password">{t('confirmPassword')}</label><input id="confirm-password" aria-label={t('confirmPassword')} type={showConfirmPassword?'text':'password'} autoComplete="new-password" placeholder={t('confirmPassword')} value={confirmPassword} onChange={event=>setConfirmPassword(event.target.value)}/><label className="password-visibility"><input type="checkbox" checked={showConfirmPassword} onChange={event=>setShowConfirmPassword(event.target.checked)}/> {t('showPassword')}</label><button type="button" className="primary full" disabled={busy||!displayName.trim()||!identity.trim()||!password||!confirmPassword} onClick={auth}>{busy?t('creatingAccount'):t('createAccount')}</button><button type="button" className="text-button" disabled={busy} onClick={()=>{setMode('login');setPassword('');setConfirmPassword('');setError('');setAuthNotice('');}}>{t('backToSignIn')}</button></>}{authNotice&&<div className="auth-notice" role="status">{authNotice}</div>}{error&&<div className="error" role="alert">{error}</div>}<div className="auth-footer">{!window.vicpro?.platform&&<button type="button" className="secondary-action" onClick={()=>void installVicPro()}><Download aria-hidden="true"/> {t('installApp')}</button>}</div></div></main></>;
if(session?.user?.id&&platformConfig?.maintenance_mode===true&&!isSuperAdmin){
 const message=platformConfig.maintenance_message||'VicPro Phone is temporarily undergoing maintenance. Please try again shortly.';
 return <div className="app-shell vicpro-maintenance-page"><main className="main" id="main-content" tabIndex={-1}><section className="home-dashboard" role="status" aria-live="polite"><div className="home-welcome"><div><span className="eyebrow">VICPRO PHONE SERVICE NOTICE</span><h3>VicPro Phone is under maintenance</h3><p>{message}</p></div></div><button type="button" className="primary" onClick={()=>void supabase?.auth.signOut()}>Sign out</button></section></main></div>;
}
return <div className="app-shell"><a className="skip-link" href="#main-content">Skip to main content</a><div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div><div className="sr-only" role="alert" aria-atomic="true">{error}</div><aside className="sidebar" hidden={['profile','settings','system-settings','notifications','groups','group-settings','language','assistant-menu','assistant','assistant-settings','assistant-feedback-inbox','super-admin','upgrade','chat-settings','conversation-menu','media','newchat'].includes(tab)}><div className="brand"><div className="brand-icon"><Phone/></div><span>VicPro <b>Phone</b></span></div><nav className="primary-nav" aria-label="Main navigation"><div className="nav-label" role="heading" aria-level={2}>Workspace</div><button type="button" id="home-navigation" aria-current={tab==='home'?'page':undefined} className={tab==='home'?'nav active':'nav'} onClick={()=>{setTab('home');setActive(null);setInboxView('all');}}><Home aria-hidden="true"/>Home</button></nav><div className="sidebar-bottom"><div className="secure"><ShieldCheck aria-hidden="true"/><span><b>Account access</b><small>Signed-in account</small></span></div></div></aside><main className="main" id="main-content" tabIndex={-1}>{platformConfig?.announcement_enabled&&platformConfig.announcement_message&&<div className="vicpro-announcement-banner" role="status" aria-live="polite"><b>VicPro announcement</b><span>{platformConfig.announcement_message}</span></div>}<header className="topbar"><div><span className="eyebrow">YOUR CONNECTIONS</span><h2>{tab==='home'?'Home':tab==='chats'?'Chats':tab==='contacts'?'Find people':tab==='groups'?'Groups':tab==='group-settings'?'Group Settings':tab==='conversation-menu'?'Conversation menu':tab==='settings'?'Settings menu':tab==='system-settings'?'System Settings':tab==='newchat'?'Start a new chat':tab==='media'?'Media':tab==='language'?languageText('title'):tab==='profile'?'Profile Settings':tab==='assistant-menu'?'VicPro AI Assistant menu':tab==='assistant-feedback-inbox'?'AI Feedbacks':tab==='assistant'?'Chat with VicPro AI Assistant':tab==='assistant-settings'?'VicPro AI Assistant settings':tab==='super-admin'?'VicPro Super Admin Dashboard':tab==='upgrade'?'Upgrade VicPro AI subscription':tab==='chat-settings'?'Chat Settings':tab==='notifications'?'Notification Settings':'Call history'}</h2></div><div className="top-actions"><span className="online"><i/> Online</span><button type="button" className="top-menu-button" hidden={['profile','settings','system-settings','notifications','groups','group-settings','language','assistant-menu','assistant','assistant-settings','assistant-feedback-inbox','super-admin','upgrade','chat-settings','conversation-menu','media','newchat'].includes(tab)} onClick={()=>openPanel('conversation-menu')}><MessageCircle aria-hidden="true"/> Conversation menu</button><button type="button" className="top-menu-button" hidden={['profile','settings','system-settings','notifications','groups','group-settings','language','assistant-menu','assistant','assistant-settings','assistant-feedback-inbox','super-admin','upgrade','chat-settings','conversation-menu','media','newchat'].includes(tab)} onClick={()=>openPanel('groups')}><Users aria-hidden="true"/> Groups</button><details className="account-dropdown" hidden={['profile','settings','system-settings','notifications','groups','group-settings','language','assistant-menu','assistant','assistant-settings','assistant-feedback-inbox','super-admin','upgrade','chat-settings','conversation-menu','media','newchat'].includes(tab)}><summary ref={accountMenuSummaryRef as any} aria-label="Account menu" title="Account menu"><span className="avatar" aria-hidden="true">{initials(profile?.display_name||'VP')}</span><span className="account-short-name">Account menu</span><MoreHorizontal aria-hidden="true"/></summary><div className="account-menu"><div className="account-menu-heading"><b>{profile?.display_name||'VicPro user'}</b><small>{profile?.vicpro_id||'VicPro account'}</small></div><button type="button" onClick={e=>{(e.currentTarget.closest('.account-dropdown') as HTMLDetailsElement|null)?.removeAttribute('open');openPanel('profile');}}><UserRound aria-hidden="true"/> Profile Settings</button><button type="button" onClick={e=>{(e.currentTarget.closest('.account-dropdown') as HTMLDetailsElement|null)?.removeAttribute('open');openPanel('upgrade');}}><CreditCard aria-hidden="true"/> Upgrade AI subscription</button>{isSuperAdmin&&<button type="button" onClick={e=>{(e.currentTarget.closest('.account-dropdown') as HTMLDetailsElement|null)?.removeAttribute('open');openPanel('super-admin');}}><ShieldCheck aria-hidden="true"/> Super Admin Dashboard</button>}<button type="button" onClick={e=>{(e.currentTarget.closest('.account-dropdown') as HTMLDetailsElement|null)?.removeAttribute('open');openPanel('settings');}}><Settings aria-hidden="true"/> Settings</button><div className="account-support-link">{t('supportTitle')}: <a href="mailto:victorbett225@gmail.com?subject=VicPro%20Phone%20Support">victorbett225@gmail.com</a> · <a href="mailto:vicprophone@outlook.com?subject=VicPro%20Phone%20Support">vicprophone@outlook.com</a></div><button type="button" className="account-signout" onClick={e=>{(e.currentTarget.closest('.account-dropdown') as HTMLDetailsElement|null)?.removeAttribute('open');void logout();}}><LogOut aria-hidden="true"/> Sign out</button><button type="button" className="account-menu-close" onClick={e=>{(e.currentTarget.closest('.account-dropdown') as HTMLDetailsElement|null)?.removeAttribute('open');accountMenuSummaryRef.current?.focus();}}><X aria-hidden="true"/> Close account menu</button></div></details></div></header><div className="content">{tab==='home'?<section className="home-dashboard" aria-labelledby="home-title">
 <div className="home-welcome"><div><span className="eyebrow">YOUR PRIVATE CONNECTION SPACE</span><h3 id="home-title">Welcome{profile?.display_name?' back, '+profile.display_name:''} to VicPro Phone</h3><p>Choose what you would like to do.</p></div>{profile?.vicpro_id&&<div className="home-vicpro-id"><small>Your VicPro ID</small><b>{profile.vicpro_id}</b></div>}{isSuperAdmin&&<div className="home-vicpro-id" aria-label={adminRole==='primary_owner'?'Primary Owner account':'Super Admin account'}><small>Account role</small><b>{adminRole==='primary_owner'?'PRIMARY OWNER':'SUPER ADMIN'}</b></div>}</div>
 <div className="home-action-grid" aria-label="Main actions">
  <button type="button" className="home-action" onClick={()=>{setTab('chats');setActive(null);setInboxView('all');}}><MessageCircle aria-hidden="true"/><span><b>Open chats</b><small>View all conversations, including group chats</small></span></button>
  <button type="button" className="home-action" onClick={()=>{setQuery('');setContacts([]);setTab('contacts');void loadAddressBookContacts();}}><ContactRound aria-hidden="true"/><span><b>Add Contact</b><small>Save a person's name, email address and phone number</small></span></button>
  <button type="button" className="home-action" onClick={openAssistantMenu}><Bot aria-hidden="true"/><span><b>VicPro AI Assistant</b><small>Start a new AI chat, continue a conversation or open AI settings</small></span></button>
  <button type="button" className="home-action" onClick={()=>openPanel('upgrade')}><CreditCard aria-hidden="true"/><span><b>Upgrade AI subscription</b><small>Optional day, week, month or annual access</small></span></button>
  {isSuperAdmin&&<button type="button" className="home-action" onClick={()=>openPanel('super-admin')}><ShieldCheck aria-hidden="true"/><span><b>Super Admin Dashboard</b><small>Manage AI limits, subscription prices and service settings</small></span></button>}
 </div>
 <section className="home-support-link" aria-labelledby="home-contact-support-title"><h3 id="home-contact-support-title">{t('supportTitle')}</h3><p>{t('supportInstruction')} <a href="mailto:victorbett225@gmail.com?subject=VicPro%20Phone%20Support">victorbett225@gmail.com</a> {t('or')} <a href="mailto:vicprophone@outlook.com?subject=VicPro%20Phone%20Support">vicprophone@outlook.com</a>.</p><p className="muted">{t('supportAutomaticNote')}</p></section>
 </section>:tab==='super-admin'?<VicProAdmin client={supabase!} onClose={closePanel}/>:tab==='upgrade'?<VicProUpgrade client={supabase!} onClose={closePanel}/>:tab==='conversation-menu'?<section className="settings-panel conversation-menu-panel" aria-labelledby="conversation-menu-title"><div className="settings-heading"><div><h3 id="conversation-menu-title">Conversation menu</h3><p className="muted">Start a conversation, find an existing chat or manage shared media and message preferences.</p></div></div><button type="button" className="settings-category" onClick={()=>openStartNewChat()}><Plus aria-hidden="true"/><span><b>Start new chat</b><small>Find a person by name, email, phone number or VicPro ID.</small></span></button><button type="button" className="settings-category" onClick={()=>{setQuery('');setActive(null);setInboxView('all');openPanel('chats');}}><Search aria-hidden="true"/><span><b>Search chats</b><small>Browse your existing one-to-one and group conversations.</small></span></button><button type="button" className="settings-category" onClick={()=>openPanel('media')}><ImageIcon aria-hidden="true"/><span><b>Media menu</b><small>Browse and play voice notes, audio, videos, photos and attachments.</small></span></button><div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close conversation menu</button></div></section>:tab==='newchat'?<section className="new-chat-panel" aria-labelledby="new-chat-title"><div className="settings-heading"><div><h3 id="new-chat-title">Start a new chat</h3><p className="muted">Search by the person's saved contact name, email address or phone number, then choose the matching person to open the conversation.</p></div><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close</button></div><form className="new-chat-search" onSubmit={event=>{event.preventDefault();searchNewChat();}}><label htmlFor="new-chat-search">Who would you like to message?</label><div className="searchbar"><Search aria-hidden="true"/><input id="new-chat-search" type="search" role="combobox" aria-autocomplete="list" aria-expanded={newChatSuggestions.length>0} aria-controls="new-chat-suggestions" aria-activedescendant={activeSuggestionIndex>=0?'new-chat-option-'+activeSuggestionIndex:undefined} value={query} onChange={event=>{setQuery(event.target.value);setContacts([]);setActiveSuggestionIndex(-1);}} onKeyDown={event=>{if(event.key==='ArrowDown'&&newChatSuggestions.length){event.preventDefault();setActiveSuggestionIndex(index=>index<newChatSuggestions.length-1?index+1:0);}else if(event.key==='ArrowUp'&&newChatSuggestions.length){event.preventDefault();setActiveSuggestionIndex(index=>index<=0?newChatSuggestions.length-1:index-1);}else if(event.key==='Enter'&&newChatSuggestions.length){event.preventDefault();chooseNewChatSuggestion(activeSuggestionIndex>=0?activeSuggestionIndex:0);}}} placeholder="Search by contact name, email address or phone number" autoComplete="off"/><button type="submit" className="primary" disabled={busy||!query.trim()}>Find and start chat</button></div><p className="muted">Type a saved contact name, email address or phone number. Press Enter to search. Use Tab to search and open a direct conversation.</p></form><div className="new-chat-results" aria-live="polite"><h4>Matching people</h4>{query.trim()&&newChatSuggestions.length===0?<p className="muted">No saved matches yet. Press Find and start chat to search registered VicPro accounts.</p>:null}<div id="new-chat-suggestions" role="listbox" aria-label="Contact suggestions">{newChatSuggestions.map((item,index)=><button type="button" role="option" id={'new-chat-option-'+index} aria-selected={activeSuggestionIndex===index} className={'new-chat-suggestion '+(activeSuggestionIndex===index?'selected':'')} key={item.kind+'-'+item.id} disabled={busy} onMouseEnter={()=>setActiveSuggestionIndex(index)} onClick={()=>chooseNewChatSuggestion(index)}><span className="contact-info"><b>{item.label}</b><small>{item.detail}</small></span><span className="suggestion-action">Start chat</span></button>)}</div></div><div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close new chat</button></div></section>:tab==='language'?<section className="settings-panel language-panel" aria-labelledby="account-language-title"><div className="settings-heading"><div><h3 id="account-language-title">{languageText('title')}</h3><p className="muted">{languageText('description')}</p></div><button type="button" className="secondary-action" onClick={closeLanguageMenu}><X aria-hidden="true"/> {languageText('close')}</button></div><div className="settings-row"><div><b>{languageText('fieldLabel')}</b><p className="muted">{languageText('description')}</p></div><select id="account-language-select" autoFocus aria-label={languageText('fieldLabel')} aria-describedby="account-language-status" value={language} onChange={event=>void changeLanguage(event.target.value)}>{SUPPORTED_LANGUAGES.map(item=><option key={item.code} value={item.code}>{item.label}</option>)}</select></div><p id="account-language-status" className="muted" role="status" aria-live="polite">{languageSaving?languageText('saving'):languageSaveStatus}</p><div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close language settings</button></div></section>:tab==='profile'?<ProfileSettings client={supabase!} userId={session?.user?.id||''} email={profile?.email||session?.user?.email||''} profile={profile} contacts={savedContacts} onProfileUpdated={patch=>setProfile(old=>old?{...old,...patch,display_name:patch.display_name??old.display_name}:old)} onClose={closePanel}/>:tab==='media'?<MediaLibrary client={supabase!} userId={session?.user?.id||''} chats={chats.map(chat=>({id:chat.id,title:chat.title}))} onClose={closePanel}/>:tab==='chat-settings'?<section className="settings-panel chat-settings-panel" aria-labelledby="chat-settings-title"><div className="settings-heading"><div><h3 id="chat-settings-title">Chat Settings</h3><p className="muted">Control disappearing messages, how messages are sent and what appears in notifications.</p></div></div><section className="settings-note disappearing-message-settings" aria-labelledby="disappearing-messages-title"><h4 id="disappearing-messages-title">Disappearing messages</h4><p className="muted">When enabled, each new message you send in a conversation receives an expiry time. Messages and attachments become unavailable after that time for all members of that conversation. Existing messages are not changed.</p><button type="button" className="settings-toggle" aria-pressed={disappearingMessagesEnabled} onClick={()=>{const next=!disappearingMessagesEnabled;setDisappearingMessagesEnabled(next);localStorage.setItem('vicpro-disappearing-messages',String(next));setAnnouncement(next?'Disappearing messages are on for new messages.':'Disappearing messages are off for new messages.');}}><span><b>Disappearing messages</b><small>{disappearingMessagesEnabled?'On for new messages':'Off'}</small></span><strong>{disappearingMessagesEnabled?'On':'Off'}</strong></button><div className="settings-row"><label htmlFor="disappearing-message-duration">Default expiry duration for new messages</label><select id="disappearing-message-duration" value={String(disappearingMessagesHours)} disabled={!disappearingMessagesEnabled} onChange={event=>{const value=Number(event.target.value);setDisappearingMessagesHours(value);localStorage.setItem('vicpro-disappearing-hours',String(value));setAnnouncement('New messages will disappear after '+(value===24?'24 hours':value===168?'7 days':'30 days')+'.');}}><option value="24">24 hours</option><option value="168">7 days</option><option value="720">30 days</option></select></div></section><div className="settings-row"><div><b>Press Enter to send</b><p className="muted">When this is on, Enter sends your message. When it is off, use Ctrl+Enter on Windows or Command+Enter on Mac to send.</p></div><button type="button" className="settings-toggle" aria-pressed={enterToSend} onClick={()=>{const next=!enterToSend;setEnterToSend(next);localStorage.setItem('vicpro-enter-to-send',String(next));setAnnouncement(next?'Enter will send chat messages.':'Use Ctrl+Enter or Command+Enter to send chat messages.');}}><span><b>Enter is send</b><small>{enterToSend?'On':'Off'}</small></span><strong>{enterToSend?'On':'Off'}</strong></button></div><div className="settings-row"><div><b>Message previews in notifications</b><p className="muted">When on, notification banners can show the text of a new message. When off, they show a general new-message notice instead.</p></div><button type="button" className="settings-toggle" aria-pressed={showMessagePreview} onClick={()=>{const next=!showMessagePreview;setShowMessagePreview(next);localStorage.setItem('vicpro-show-message-preview',String(next));setAnnouncement(next?'Message previews are enabled.':'Message previews are hidden in notifications.');}}><span><b>Show message preview</b><small>{showMessagePreview?'On':'Off'}</small></span><strong>{showMessagePreview?'On':'Off'}</strong></button></div><section className="settings-note" aria-labelledby="message-info-title"><h4 id="message-info-title">Message information</h4><p>VicPro displays message status in each conversation. Sent, delivered and read information appears with the message when available, including the time it was read.</p></section><section className="settings-note chat-cleanup-settings" aria-labelledby="delete-my-chats-title"><h4 id="delete-my-chats-title">Delete all my chats</h4><p>Remove all one-to-one chats and group chats from your own VicPro account. You will leave groups, but messages, group posts and attachments are kept for other participants. If you created a group, VicPro transfers its administrator role to a remaining member before you leave.</p><button type="button" className="danger-action" disabled={clearingMyChats} onClick={()=>void clearAllMyChats()}><Trash2 aria-hidden="true"/> {clearingMyChats?'Deleting your chats…':'Delete all my chats from my account'}</button></section><div className="settings-bottom-actions"><button type="button" className="primary" onClick={saveChatSettings}>Save settings</button><button type="button" className="secondary-action" onClick={closeChatSettings}><X aria-hidden="true"/> Close Chat Settings</button></div></section>:tab==='assistant-menu'?<section className="assistant-panel assistant-menu-panel" aria-labelledby="assistant-menu-title"><div className="assistant-header"><div><h3 id="assistant-menu-title">VicPro AI Assistant menu</h3><p>Choose what you would like to do.</p></div><button type="button" className="secondary-action" onClick={closeAssistantMenu}><X aria-hidden="true"/> Close</button></div><div className="assistant-menu-actions" role="group" aria-label="VicPro AI Assistant options"><button type="button" className="assistant-menu-option" ref={element=>{assistantMenuButtonRefs.current[0]=element;}} onKeyDown={event=>assistantMenuKeyDown(event,0)} onClick={()=>{createNewAssistantChat();setTab('assistant');toggleAssistantVoiceMode();}}><span><b>Start a voice conversation</b><small>Open a new AI chat and start listening immediately. Allow microphone access when asked.</small></span><span>Voice</span></button><button type="button" className="assistant-menu-option" ref={element=>{assistantMenuButtonRefs.current[1]=element;}} onKeyDown={event=>assistantMenuKeyDown(event,1)} onClick={()=>{setTab('assistant');window.setTimeout(()=>assistantInputRef.current?.focus(),80);}}><span><b>Continue with VicPro AI</b><small>Return to your saved AI conversation.</small></span><span>Open</span></button><button type="button" className="assistant-menu-option" ref={element=>{assistantMenuButtonRefs.current[2]=element;}} onKeyDown={event=>assistantMenuKeyDown(event,2)} onClick={()=>setTab('assistant-settings')}><span><b>Open AI Assistant settings</b><small>Choose online speech-service voices, read-aloud preferences and web access.</small></span><span>Settings</span></button>{isSuperAdmin&&<button type="button" className="assistant-menu-option" ref={element=>{assistantMenuButtonRefs.current[3]=element;}} onKeyDown={event=>assistantMenuKeyDown(event,3)} onClick={openAssistantFeedbackInbox}><span><b>AI Feedbacks</b><small>Read anonymous user reports and suggestions about VicPro AI responses.</small></span><span>Owner inbox</span></button>}<button type="button" className="assistant-menu-option" ref={element=>{assistantMenuButtonRefs.current[4]=element;}} onKeyDown={event=>assistantMenuKeyDown(event,4)} onClick={openVicProSupportEmail}><span><b>Contact Support</b><small>Open an email to victorbett225@gmail.com and vicprophone@outlook.com for help, complaints or suggestions.</small></span><span>Email</span></button></div><div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={closeAssistantMenu}>Close AI Assistant menu</button></div></section>:tab==='assistant-feedback-inbox'?<section className="assistant-panel assistant-feedback-inbox" aria-labelledby="assistant-feedback-inbox-title"><div className="assistant-header"><div><h3 id="assistant-feedback-inbox-title" tabIndex={-1}>AI Feedbacks</h3><p>Reports are visible only to approved VicPro owners. A private account reference is used to deliver acknowledgements and owner replies to the reporter’s VicPro message inbox. Account contact details are not displayed with the report.</p></div><button type="button" className="secondary-action" onClick={closeAssistantFeedbackInbox}><X aria-hidden="true"/> Close AI Feedbacks</button></div><div className="assistant-feedback-inbox-toolbar"><p className="assistant-note" role="status" aria-live="polite">{assistantFeedbackInbox.length} feedback message{assistantFeedbackInbox.length===1?'':'s'} available.</p><div className="assistant-feedback-actions"><button type="button" className="secondary-action" disabled={assistantFeedbackInboxLoading||assistantFeedbackActionId==='all'} onClick={()=>void loadAssistantFeedbackInbox()}><RefreshCw aria-hidden="true"/> {assistantFeedbackInboxLoading?'Refreshing…':'Refresh feedback'}</button><button type="button" className="secondary-action danger-action" disabled={!assistantFeedbackInbox.length||assistantFeedbackActionId!==null} onClick={()=>void deleteAllAssistantFeedbacks()}><Trash2 aria-hidden="true"/> Delete all messages</button><button type="button" className="secondary-action" onClick={closeAssistantFeedbackInbox}>Close</button></div></div>{assistantFeedbackInboxError&&<p className="assistant-note error" role="alert">{assistantFeedbackInboxError}</p>}{assistantFeedbackInboxLoading&&!assistantFeedbackInbox.length?<p className="assistant-thinking" role="status">Loading AI feedback…</p>:!assistantFeedbackInbox.length&&!assistantFeedbackInboxError?<p className="assistant-note">There are no AI feedback messages yet. New reports will appear here when users submit them.</p>:<div className="assistant-feedback-inbox-list" aria-label="AI feedback messages">{assistantFeedbackInbox.map(item=>{const readKey='assistant-feedback-'+item.id;const spokenText=['A user reported a bad VicPro AI response.','Reason: '+item.reason,item.suggestion?'Suggested improvement: '+item.suggestion:''].filter(Boolean).join('\\n\\n');return <article className="assistant-feedback-inbox-card" key={item.id}><div className="assistant-feedback-inbox-meta"><span className={item.read_at?'assistant-feedback-read':'assistant-feedback-unread'}>{item.read_at?'Read':'New feedback'}</span><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('en-KE',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Nairobi'})}</time></div><h4>Why the AI response was bad</h4><p className="assistant-feedback-inbox-message">{item.reason}</p>{item.suggestion&&<><h4>Suggested improvement</h4><p className="assistant-feedback-inbox-message">{item.suggestion}</p></>}<details className="assistant-feedback-message-menu" onToggle={focusAssistantMenuFirst}><summary id={'assistant-feedback-menu-'+item.id} aria-haspopup="menu">Message context menu</summary><div className="assistant-feedback-message-menu-items" role="menu" aria-label="Actions for this feedback message" data-keyboard-menu onKeyDown={assistantMenuKeyDown}><button type="button" role="menuitem" data-menu-item="true" disabled={!!item.read_at||assistantFeedbackActionId===item.id} onClick={()=>void markAssistantFeedbackRead(item.id)}>Mark as read</button><button type="button" role="menuitem" data-menu-item="true" onClick={()=>copyAssistantFeedback(item)}>Copy message</button><button type="button" role="menuitem" data-menu-item="true" disabled={!item.can_reply} title={item.can_reply?'Send a private reply to the reporter’s VicPro inbox':'This older report has no private account route.'} onClick={()=>openAssistantFeedbackReply(item.id,item.can_reply)}>Reply in VicPro inbox</button><button type="button" role="menuitem" data-menu-item="true" onClick={()=>readAssistantFeedback(item)}>Read aloud</button><button type="button" role="menuitem" data-menu-item="true" className="danger-action" disabled={assistantFeedbackActionId===item.id} onClick={()=>void deleteAssistantFeedback(item.id)}>Delete this message</button></div></details>{assistantReadingKey===readKey&&assistantSpeechStatus!=='idle'&&<div className="assistant-feedback-read-controls" aria-label="Read aloud controls"><button type="button" className="secondary-action" onClick={()=>readAssistantAnswer(spokenText,readKey)}>{assistantSpeechStatus==='speaking'?<Pause aria-hidden="true"/>:<Play aria-hidden="true"/>}{assistantSpeechStatus==='speaking'?'Pause reading aloud':'Resume reading aloud'}</button><button type="button" className="secondary-action" onClick={()=>stopAssistantReadAloud(true)}><VolumeX aria-hidden="true"/> Stop reading aloud</button></div>}{assistantFeedbackReplyTo===item.id&&<form className="assistant-feedback-reply-form" onSubmit={event=>{event.preventDefault();void sendAssistantFeedbackReply(item.id);}}><label htmlFor={'assistant-feedback-reply-'+item.id}>Reply to this person in their VicPro inbox</label><textarea id={'assistant-feedback-reply-'+item.id} rows={3} maxLength={2000} required value={assistantFeedbackReplyText} onChange={event=>setAssistantFeedbackReplyText(event.target.value)} placeholder="Type a private message for this person."/><div className="assistant-feedback-actions"><button type="button" className="secondary-action" disabled={assistantFeedbackReplyBusy} onClick={()=>{setAssistantFeedbackReplyTo(null);setAssistantFeedbackReplyText('');window.setTimeout(()=>document.getElementById('assistant-feedback-menu-'+item.id)?.focus(),50);}}>Cancel reply</button><button type="submit" className="primary" disabled={assistantFeedbackReplyBusy||!assistantFeedbackReplyText.trim()}>{assistantFeedbackReplyBusy?'Sending reply…':'Send reply to VicPro inbox'}</button></div></form>}</article>;})}</div>}</section>:tab==='assistant'?<section className="assistant-panel" aria-label="VicPro AI assistant"><div className="assistant-header"><div className="assistant-heading-copy"><h3>Chat with VicPro AI Assistant</h3><p>Powered by Groq</p></div><div className="assistant-primary-menus"><details className="assistant-chat-menu" onToggle={focusAssistantMenuFirst}><summary aria-haspopup="menu">Chat menu</summary><div className="assistant-menu-items" role="menu" aria-label="Chat menu" data-keyboard-menu onKeyDown={assistantMenuKeyDown}><button type="button" role="menuitem" data-menu-item="true" disabled={assistantBusy} onClick={event=>{(event.currentTarget.closest('details') as HTMLDetailsElement|null)?.removeAttribute('open');createNewAssistantChat();}}><Plus aria-hidden="true"/> Start a new chat</button><button type="button" role="menuitemcheckbox" data-menu-item="true" aria-checked={assistantForceWebSearch} disabled={assistantBusy} onClick={event=>{const next=!assistantForceWebSearch;setAssistantForceWebSearch(next);(event.currentTarget.closest('details') as HTMLDetailsElement|null)?.removeAttribute('open');setAnnouncement(next?'Web search is enabled for your next question.':'Web search for the next question is turned off.');}}><Search aria-hidden="true"/> Search web for next question</button><button type="button" role="menuitem" data-menu-item="true" disabled={assistantBusy||assistantChats.findIndex(chat=>chat.id===activeAssistantChatId)<0||assistantChats.findIndex(chat=>chat.id===activeAssistantChatId)>=assistantChats.length-1} onClick={event=>{(event.currentTarget.closest('details') as HTMLDetailsElement|null)?.removeAttribute('open');navigateAssistantChat('previous');}}>Move to the previous chat</button><button type="button" role="menuitem" data-menu-item="true" disabled={assistantBusy||assistantChats.findIndex(chat=>chat.id===activeAssistantChatId)<=0} onClick={event=>{(event.currentTarget.closest('details') as HTMLDetailsElement|null)?.removeAttribute('open');navigateAssistantChat('next');}}>Move to the next chat</button><button type="button" role="menuitem" data-menu-item="true" className="danger-action" disabled={assistantBusy||!assistantChats.length} onClick={event=>{(event.currentTarget.closest('details') as HTMLDetailsElement|null)?.removeAttribute('open');deleteAllAssistantChats();}}><Trash2 aria-hidden="true"/> Delete all chats</button></div></details><span className="assistant-current-chat" aria-live="polite">{assistantChats.find(chat=>chat.id===activeAssistantChatId)?.title||'New AI chat'}</span></div></div><p className="assistant-note">Ask questions, get explanations, draft messages, or brainstorm ideas. Your AI chats are saved only on this device. Choose Saved AI chats to switch between conversations, or New chat to start another one. Your prompts are sent to Groq for an answer.</p><button type="button" className="secondary-action assistant-upgrade-button" onClick={()=>openPanel('upgrade')}><CreditCard aria-hidden="true"/> Upgrade AI subscription</button>{assistantQuotaSummary&&<p className="assistant-note" role="status" aria-live="polite">{assistantQuotaSummary}</p>}{badFeedbackIndex!==null&&<div className="assistant-feedback-dialog" role="dialog" aria-modal="true" aria-labelledby="assistant-feedback-title" aria-describedby="assistant-feedback-instructions assistant-feedback-privacy" tabIndex={-1}><form className="assistant-feedback-form" onSubmit={event=>{event.preventDefault();void submitBadAssistantFeedback();}}><h4 id="assistant-feedback-title">Report a bad AI response</h4><p id="assistant-feedback-instructions" className="assistant-feedback-instructions" role="status" aria-live="polite">Please explain why this answer was bad in the first text box. This box is required. Then press Tab to reach the second text box, where you can leave an optional suggestion for improving VicPro.</p><p id="assistant-feedback-privacy" className="assistant-feedback-privacy"><strong>Privacy warning:</strong> Do not enter your name, email address, phone number, VicPro ID, or other personal contact details. VicPro privately links this report to your account only to deliver an acknowledgement and any owner reply to your VicPro message inbox. Your account contact details are not displayed with the report. Common email addresses and phone-number patterns are also masked when the report is saved.</p><label htmlFor="assistant-bad-feedback-reason">Reason this response was bad (required)</label><textarea id="assistant-bad-feedback-reason" aria-describedby="assistant-feedback-instructions assistant-feedback-privacy" rows={4} required minLength={3} maxLength={2000} autoFocus value={badFeedbackReason} onChange={event=>setBadFeedbackReason(event.target.value)} placeholder="Explain what was wrong, missing, or unhelpful."/><label htmlFor="assistant-bad-feedback-suggestion">Optional suggestion for VicPro</label><textarea id="assistant-bad-feedback-suggestion" aria-describedby="assistant-feedback-privacy" rows={3} maxLength={2000} value={badFeedbackSuggestion} onChange={event=>setBadFeedbackSuggestion(event.target.value)} placeholder="Suggest how VicPro could improve the response or app."/><div className="assistant-feedback-actions"><button type="button" className="secondary-action" disabled={feedbackBusy} onClick={()=>{const index=badFeedbackIndex;setBadFeedbackIndex(null);setBadFeedbackReason('');setBadFeedbackSuggestion('');window.setTimeout(()=>document.getElementById('assistant-bad-feedback-open-'+index)?.focus(),60);}}>Cancel and close</button><button type="submit" className="primary" disabled={feedbackBusy||badFeedbackReason.trim().length<3}>{feedbackBusy?'Sending and closing…':'Send and close'}</button></div></form></div>}<div className="assistant-transcript" role="log" aria-label="Conversation with VicPro Assistant" aria-live="polite" aria-relevant="additions"><div className="assistant-welcome"><b>Welcome to VicPro Assistant.</b><span>How can I help you today?</span></div>{assistantLoadedFor!==session?.user?.id?<p className="assistant-thinking" role="status">Loading your private assistant history…</p>:assistantMessages.map((item,index)=><article className={'assistant-message '+(item.role==='user'?'assistant-user':'assistant-reply')} key={'assistant-message-'+activeAssistantChatId+'-'+index}><b>{item.role==='user'?'You':'VicPro AI Assistant'}</b><p>{renderAssistantMessageText(item.content)}</p>{item.role==='assistant'&&item.artifact&&<div className="assistant-generated-file"><p>Your file is ready: <b>{item.artifact.fileName}</b></p><button type="button" className="secondary-action" onClick={()=>downloadAssistantArtifact(item.artifact!,index)}><Download aria-hidden="true"/> Download {item.artifact.fileName}</button></div>}{item.role==='assistant'&&<details className="assistant-response-actions" onToggle={focusAssistantMenuFirst}><summary aria-label={'Response menu for AI response '+(index+1)} aria-haspopup="menu">Response menu</summary><div className="assistant-response-action-list" role="menu" aria-label={'Response menu for answer '+(index+1)} data-keyboard-menu onKeyDown={assistantMenuKeyDown}><button type="button" role="menuitemcheckbox" data-menu-item="true" aria-checked={assistantFeedback[String(index)]==='good'} onClick={()=>toggleAssistantResponseFeedback(index,'good')}><ThumbsUp aria-hidden="true"/> Good response</button><button type="button" id={'assistant-bad-feedback-open-'+index} role="menuitemcheckbox" data-menu-item="true" aria-haspopup="dialog" aria-checked={assistantFeedback[String(index)]==='bad'} onClick={event=>{(event.currentTarget.closest('details.assistant-response-actions') as HTMLDetailsElement|null)?.removeAttribute('open');toggleAssistantResponseFeedback(index,'bad');}}><ThumbsDown aria-hidden="true"/> Bad response</button><button type="button" role="menuitem" data-menu-item="true" onClick={()=>void copyAssistantResponse(item.content)}><FileText aria-hidden="true"/> Copy response</button><button type="button" role="menuitem" data-menu-item="true" className="danger-action" disabled={assistantBusy} onClick={event=>{(event.currentTarget.closest('details.assistant-response-actions') as HTMLDetailsElement|null)?.removeAttribute('open');deleteCurrentAssistantChat();}}><Trash2 aria-hidden="true"/> Delete this chat</button><details className="assistant-download-menu" onToggle={focusAssistantMenuFirst}><summary role="menuitem" data-menu-item="true" aria-haspopup="menu">Download menu</summary><div className="assistant-download-actions" role="menu" aria-label="Download menu" data-keyboard-menu onKeyDown={assistantMenuKeyDown}><button type="button" role="menuitem" data-menu-item="true" onClick={()=>void downloadAssistantMessage(item,index)}><Download aria-hidden="true"/> Download</button></div></details><button type="button" role="menuitem" data-menu-item="true" aria-pressed={assistantReadingKey===('assistant-message-'+index)&&assistantSpeechStatus!=='idle'} onClick={()=>readAssistantAnswer(item.content,'assistant-message-'+index)}>{assistantReadingKey===('assistant-message-'+index)&&assistantSpeechStatus==='speaking'?<Pause aria-hidden="true"/>:assistantReadingKey===('assistant-message-'+index)&&assistantSpeechStatus==='paused'?<Play aria-hidden="true"/>:<Volume2 aria-hidden="true"/>}{assistantReadingKey===('assistant-message-'+index)&&assistantSpeechStatus==='speaking'?' Pause reading aloud':assistantReadingKey===('assistant-message-'+index)&&assistantSpeechStatus==='paused'?' Resume reading aloud':' Read aloud'}</button><button type="button" role="menuitem" data-menu-item="true" disabled={assistantSpeechStatus==='idle'} onClick={()=>stopAssistantReadAloud(true)}><VolumeX aria-hidden="true"/> Stop reading aloud</button></div></details>}</article>)}{assistantBusy&&<p className="assistant-thinking" role="status">Groq is preparing an answer…</p>}</div><form className="assistant-composer" onSubmit={event=>{event.preventDefault();void sendAssistantMessage();}}><section className="assistant-screen-share-tools" aria-label="AI camera and screen sharing">{describerCameraActive&&<><video ref={describerCameraVideoRef} className="assistant-visual-preview" autoPlay muted playsInline aria-label="Camera preview for VicPro AI Assistant"/><p className="muted" role="status" aria-live="polite">{assistantLiveVisionActive?assistantLiveVisionStatus:"Camera is active. No image is sent until you request a camera description or start Live Vision Conversation."}</p></>}{!describerCameraActive&&<p className="muted" role="status" aria-live="polite">{describerStatus}</p>}
 <div className="assistant-visual-actions">
  <button type="button" className="secondary-action" aria-pressed={assistantVoiceModeActive} onClick={toggleAssistantVoiceMode} disabled={!assistantVoiceModeActive&&(assistantBusy||assistantLoadedFor!==session?.user?.id||assistantListening)}><Mic aria-hidden="true"/> {assistantVoiceModeActive?'Stop Voice mode':'Start Voice mode'}</button>{assistantVoiceModeActive&&assistantSpeechStatus!=='idle'&&<button type="button" className="secondary-action" onClick={()=>{stopAssistantReadAloud(false);window.setTimeout(()=>{if(assistantVoiceModeRef.current&&!assistantRecognitionRef.current)startAssistantVoiceModeRecognition();},100);setAnnouncement('VicPro AI reply stopped. Voice mode is listening again.');}}><Mic aria-hidden="true"/> Interrupt reply and listen</button>}{assistantVoiceModeActive&&<p className="assistant-note" role="status" aria-live="polite">Voice mode waits 20 seconds after your last words before sending your question. The microphone pauses while VicPro speaks, then listening resumes automatically. Use Interrupt reply and listen to cut an answer short.</p>}<button type="button" className="secondary-action" aria-pressed={describerCameraActive} onClick={()=>describerCameraActive?stopDescriberCamera():void startDescriberCamera()} disabled={assistantBusy}><Camera aria-hidden="true"/> {describerCameraActive?"Stop camera":"Start camera"}</button><button type="button" className="secondary-action" onClick={()=>{const image=captureVisualFrame(describerCameraVideoRef.current);if(!image){setAnnouncement("The camera image is not ready yet. Keep the camera on and try again.");return;}void sendAssistantMessage(assistantDraft.trim()||"Please describe what is visible in this camera image.",true,image,"camera");}} disabled={!describerCameraActive||assistantBusy}><Eye aria-hidden="true"/> Describe camera view</button><button type="button" className="secondary-action" aria-pressed={assistantLiveVisionActive} onClick={()=>assistantLiveVisionActive?void stopLiveVisionConversation():void startLiveVisionConversation()} disabled={!assistantLiveVisionActive&&(assistantBusy||assistantLoadedFor!==session?.user?.id)}><Eye aria-hidden="true"/> {assistantLiveVisionActive?'Stop Live Vision Conversation':'Start Live Vision Conversation'}</button><button type="button" className="secondary-action" aria-pressed={assistantScreenSharing} disabled={assistantBusy||assistantLoadedFor!==session?.user?.id} onClick={()=>assistantScreenSharing?stopAssistantScreenShare():void startAssistantScreenShare()}><MonitorUp aria-hidden="true"/> {assistantScreenSharing?'Stop screen sharing':'Share screen'}</button>
  {assistantScreenSharing&&<button type="button" className="secondary-action" onClick={()=>void sendAssistantMessage('Please describe what is currently visible on my shared screen.',false)} disabled={assistantBusy}><Eye aria-hidden="true"/> Describe shared screen now</button>}
 </div>
 {assistantScreenSharing&&<><video ref={assistantScreenVideoRef} className="assistant-visual-preview" autoPlay muted playsInline aria-label="Preview of the screen currently shared with VicPro AI"/><p className="muted" role="status" aria-live="polite">Screen sharing is active. A still frame is included when you send a text question or ask VicPro AI to describe the screen. No continuous video is uploaded. Stop sharing at any time.</p></>}
 {!assistantScreenSharing&&<p className="muted">Screen sharing works with text chat and Voice Mode. Select Share screen, choose a screen or window, then send a question or press Describe shared screen now.</p>}
</section><input ref={assistantFileInputRef} type="file" accept="image/*,video/*" hidden aria-label="Choose an image or video for VicPro AI" onChange={event=>setAssistantAttachmentFile(event.target.files?.[0]||null)}/> <button type="button" className="secondary-action" onClick={()=>assistantFileInputRef.current?.click()} disabled={assistantBusy||assistantLoadedFor!==session?.user?.id}><Paperclip aria-hidden="true"/> Attach image or video</button>{assistantAttachmentFile&&<div className="attachment-ready" role="status"><Paperclip size={14}/><span>{assistantAttachmentFile.name}</span><button type="button" aria-label="Remove AI attachment" onClick={()=>{setAssistantAttachmentFile(null);if(assistantFileInputRef.current)assistantFileInputRef.current.value="";}}><X size={14}/></button></div>}<div className="assistant-emoji-tools"><button type="button" className="secondary-action" aria-expanded={assistantEmojiPicker} onClick={()=>setAssistantEmojiPicker(value=>!value)}><Smile aria-hidden="true"/> {assistantEmojiPicker?'Hide emojis':'Choose emoji'}</button>{assistantEmojiPicker&&<div className="assistant-emoji-picker" role="group" aria-label="Choose an emoji">{ASSISTANT_QUICK_EMOJIS.map(emoji=><button type="button" key={emoji} aria-label={'Insert '+emoji} onClick={()=>chooseAssistantEmoji(emoji)}>{emoji}</button>)}</div>}</div><label htmlFor="assistant-message-input">Your message</label><textarea id="assistant-message-input" ref={assistantInputRef} rows={3} value={assistantDraft} onChange={event=>setAssistantDraft(event.target.value)} placeholder="Ask VicPro Assistant a question…" disabled={assistantBusy||assistantLoadedFor!==session?.user?.id||assistantTranscribing} onKeyDown={event=>{if(event.key==='Enter'&&assistantListening&&!assistantVoiceModeActive){event.preventDefault();finishAssistantDictation();}else if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();void sendAssistantMessage();}}}/><div className="assistant-composer-actions"><small>No daily VicPro request limit. Groq usage and rate limits may still apply.</small><button type="button" className="secondary-action" aria-pressed={assistantListening&&!assistantVoiceModeActive} onClick={toggleAssistantVoiceInput} disabled={assistantBusy||assistantLoadedFor!==session?.user?.id||assistantVoiceModeActive}><Mic aria-hidden="true"/> {assistantListening&&!assistantVoiceModeActive?'Dictation active':'Dictate message'}</button>{assistantListening&&!assistantVoiceModeActive&&<><button type="button" className="recording-stop" onClick={finishAssistantDictation} disabled={!assistantListening}>Stop dictation</button><button type="button" className="secondary-action" onClick={cancelAssistantDictation}>Cancel dictation</button></>}<button type="button" className="secondary-action" onClick={closeAssistantChat}><X aria-hidden="true"/> Close chat</button><button type="submit" className="primary" disabled={assistantBusy||assistantLoadedFor!==session?.user?.id||(!assistantDraft.trim()&&!assistantAttachmentFile)||assistantListening||assistantTranscribing}><Send aria-hidden="true"/> {assistantBusy?'Sending…':assistantTranscribing?'Transcribing…':'Send to VicPro AI'}</button></div>{assistantTranscribing&&<p role="status" aria-live="polite" className="muted">Transcribing your recording. The recognised text will appear in the message box when it is ready.</p>}</form><p className="assistant-disclaimer">Do not enter passwords, sign-in codes, API keys, or highly sensitive information. AI service usage may be subject to Groq account limits and charges.</p><div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={closeAssistantChat}>Close AI Assistant</button></div></section>:tab==='settings'?<section className="settings-panel settings-menu-panel" aria-labelledby="settings-menu-title"><div className="settings-heading"><div><h3 id="settings-menu-title">Settings menu</h3><p className="muted">Choose the settings area you want to open.</p></div></div><button type="button" className="settings-category" onClick={()=>openPanel('profile')}><UserRound aria-hidden="true"/><span><b>Profile Settings</b><small>Manage your name, profile picture, About information, privacy and status updates.</small></span></button><button type="button" className="settings-category" onClick={()=>openPanel('notifications')}><Volume2 aria-hidden="true"/><span><b>Notification Settings</b><small>Incoming and outgoing call tones, message sounds, group alerts and previews.</small></span></button><button type="button" className="settings-category" onClick={()=>openPanel('system-settings')}><Settings aria-hidden="true"/><span><b>System Settings</b><small>Theme, accessibility, language, taskbar notifications and account controls.</small></span></button><button type="button" className="settings-category" onClick={()=>openPanel('chat-settings')}><MessageCircle aria-hidden="true"/><span><b>Chat Settings</b><small>Message preferences and manage your own chat history.</small></span></button><div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close settings menu</button></div></section>:tab==='system-settings'?<section className="settings-panel settings-home" aria-labelledby="settings-home-title"><div className="settings-heading"><div><h3 id="settings-home-title">System Settings</h3><p className="muted">Manage the application theme, accessibility, language, system notifications and account security.</p></div><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close</button></div><button type="button" className="settings-category" onClick={()=>toggleSpokenFeedback()}><Mic aria-hidden="true"/><span><b>Spoken guidance</b><small>{spokenFeedback?'Spoken guidance is enabled. Select to turn it off.':'Spoken guidance is disabled. Select to turn it on.'}</small></span></button><section className="settings-note accessibility-options" aria-labelledby="accessibility-options-title"><h4 id="accessibility-options-title">Accessibility display options</h4><div className="settings-row"><div><b>Spoken guidance voice</b><p className="muted">Choose a natural voice installed on this device. Automatic selection prefers a non-Google voice where available. The same voice reads spoken guidance, including call status and try-again-later announcements.</p></div><select aria-label="Spoken guidance voice" value={selectedSystemVoice} onChange={event=>{setSelectedSystemVoice(event.target.value);localStorage.setItem('vicpro-system-voice',event.target.value);}}><option value="">Automatic voice for selected language</option>{availableAssistantVoices.filter(voice=>!/^google/i.test(voice.name)).map(voice=><option key={voice.name+'::'+voice.lang} value={voice.name+'::'+voice.lang}>{voice.name} ({voice.lang})</option>)}</select><button type="button" className="primary" onClick={()=>speakStatus('Hello. This is the VicPro spoken guidance voice.')}>Preview spoken guidance voice</button></div><p>These display preferences are saved on this device.</p><button type="button" className="settings-toggle" aria-pressed={largeText} onClick={()=>setLargeText(value=>!value)}><span><b>Larger text</b><small>Increase text size across the app.</small></span><strong>{largeText?'On':'Off'}</strong></button><button type="button" className="settings-toggle" aria-pressed={highContrast} onClick={()=>setHighContrast(value=>!value)}><span><b>High contrast</b><small>Increase contrast between text, controls and backgrounds.</small></span><strong>{highContrast?'On':'Off'}</strong></button><button type="button" className="settings-toggle" aria-pressed={comfortableSpacing} onClick={()=>setComfortableSpacing(value=>!value)}><span><b>Comfortable spacing</b><small>Add more space between controls and content.</small></span><strong>{comfortableSpacing?'On':'Off'}</strong></button><div className="settings-note"><h4>Appearance</h4><label htmlFor="vicpro-theme">Application theme</label><select id="vicpro-theme" value={theme} onChange={event=>{const value=event.target.value as 'system'|'light'|'dark';setTheme(value);localStorage.setItem('vicpro-theme',value);}}><option value="system">System default</option><option value="light">Light</option><option value="dark">Dark</option></select><p className="muted">System default follows the appearance selected in Windows or your device.</p></div><section className="settings-note system-notification-settings" aria-labelledby="system-notification-title"><h4 id="system-notification-title">Desktop and taskbar notifications</h4><p>Enable Windows or browser notifications so new messages and calls can appear as system alerts. On Windows, VicPro Phone can remain in the notification area when its main window is closed. You can also allow VicPro Phone notifications in Windows Settings → System → Notifications.</p><div className="settings-row"><span><b>System notification permission</b><small>{notificationsEnabled?'Enabled on this device':'Not enabled on this device'}</small></span><button type="button" className="primary" onClick={()=>void enableSystemNotifications()}>{notificationsEnabled?'Check notification permission':'Enable system notifications'}</button></div></section><section className="settings-note danger-account-section" aria-labelledby="delete-vicpro-account-title"><h4 id="delete-vicpro-account-title">Delete account</h4><p>Deleting your account permanently removes your profile and account-owned data. Shared conversations may remain available to their other members. This action cannot be undone.</p><label htmlFor="delete-account-confirm">Type DELETE to confirm</label><input id="delete-account-confirm" autoComplete="off" value={deleteConfirmation} onChange={event=>setDeleteConfirmation(event.target.value)} placeholder="DELETE"/><button type="button" className="secondary-action danger-action" disabled={deletingAccount||deleteConfirmation!=='DELETE'} onClick={()=>void deleteMyAccount()}><Trash2 aria-hidden="true"/>{deletingAccount?'Deleting account…':'Permanently delete my account'}</button></section></section><div className="settings-note"><b>Language</b><p>The selected language is used on the sign-in screen and for voice recognition and spoken announcements. Other application pages will be translated progressively.</p><label htmlFor="settings-language">Application language</label><select id="settings-language" value={language} onChange={event=>setLanguage(event.target.value)}><option value="en">English</option><option value="sw">Kiswahili</option><option value="fr">Français</option><option value="es">Español</option><option value="de">Deutsch</option><option value="nl">Nederlands</option><option value="fi">Suomi (Finnish)</option></select></div><div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close settings</button></div></section>:tab==='notifications'?<section className="settings-panel" aria-label="Notification and sound settings"><div className="settings-heading"><div><h3>Notifications</h3><p className="muted">Choose sounds for calls and messages, control system alerts and manage the Windows notification-area behaviour.</p></div><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close</button></div>{previewingSound&&<button type="button" className="stop-preview-button" onClick={()=>stopSoundPreview()}>Stop sound preview</button>}<div className="settings-row"><label htmlFor="call-sound">Incoming call ringtone</label><select id="call-sound" value={callSound} onChange={e=>{setCallSound(e.target.value);localStorage.setItem('vicpro-call-sound',e.target.value)}}><option value="sunrise">Sunny Welcome — bright melody</option><option value="waltz">Gentle Waltz — flowing 3-beat tune</option><option value="celebration">Bright Celebration — upbeat tune</option><option value="gentle">Calm Horizon — slow, mellow tune</option><option value="vicpro">VicPro Signature — original theme</option><option value="none">Silent</option>{customCallName&&<option value="custom">Uploaded: {customCallName}</option>}</select><button type="button" className="primary" onClick={()=>void previewSound('call')}>Preview call ringtone</button>{customCallName&&<button type="button" className="secondary-action" onClick={()=>void removeCustomSound('call')}>Remove uploaded call ringtone</button>}</div><div className="settings-row"><label htmlFor="outgoing-sound">Outgoing call ringback tone</label><select id="outgoing-sound" value={outgoingSound} onChange={event=>{setOutgoingSound(event.target.value);localStorage.setItem('vicpro-outgoing-sound',event.target.value);}}><option value="ringback">Classic telephone ringback</option><option value="classic">Double telephone ring</option><option value="soft">Soft chime ringback</option><option value="digital">Digital pulse</option><option value="warm">Warm melodic ring</option><option value="bright">Bright three-note ring</option><option value="none">Silent</option>{customOutgoingName&&<option value="custom">Uploaded: {customOutgoingName}</option>}</select><button type="button" className="primary" onClick={()=>void previewSound('outgoing')}>Preview outgoing ringback</button>{customOutgoingName&&<button type="button" className="secondary-action" onClick={()=>void removeCustomSound('outgoing')}>Remove uploaded outgoing ringback</button>}</div><div className="settings-row"><label htmlFor="sent-sound">Message sent sound</label><select id="sent-sound" value={sentSound} onChange={e=>{setSentSound(e.target.value);localStorage.setItem('vicpro-sent-sound',e.target.value)}}><option value="soft">Soft chime</option><option value="sent">Short sent chime</option><option value="bell">Bell tones</option><option value="classic">Classic double tone</option><option value="piano">Piano notes</option><option value="received">Three-note chime</option><option value="none">Silent</option>{customSentName&&<option value="custom">Uploaded: {customSentName}</option>}</select><button type="button" className="primary" onClick={()=>void previewSound('sent')}>Preview sent sound</button>{customSentName&&<button type="button" className="secondary-action" onClick={()=>void removeCustomSound('sent')}>Remove uploaded sent-message sound</button>}</div><div className="settings-row"><label htmlFor="received-sound">Message received sound</label><select id="received-sound" value={receivedSound} onChange={e=>{setReceivedSound(e.target.value);localStorage.setItem('vicpro-received-sound',e.target.value)}}><option value="bell">Bell tones</option><option value="received">Three-note received chime</option><option value="piano">Piano-style melody</option><option value="soft">Soft chime</option><option value="classic">Classic double tone</option><option value="sent">Short message note</option><option value="none">Silent</option>{customReceivedName&&<option value="custom">Uploaded: {customReceivedName}</option>}</select><button type="button" className="primary" onClick={()=>void previewSound('received')}>Preview received sound</button>{customReceivedName&&<button type="button" className="secondary-action" onClick={()=>void removeCustomSound('received')}>Remove uploaded received-message sound</button>}</div><div className="settings-row"><label htmlFor="custom-call-sound">Add your own call ringtone (audio, up to 8 MB)</label><input id="custom-call-sound" type="file" accept="audio/*" onChange={e=>{void saveCustomSound('call',e.currentTarget.files?.[0]);e.currentTarget.value=''}}/></div><div className="settings-row"><label htmlFor="custom-outgoing-sound">Upload your own outgoing call ringback (audio, up to 8 MB)</label><input id="custom-outgoing-sound" type="file" accept="audio/*" onChange={event=>{void saveCustomSound('outgoing',event.currentTarget.files?.[0]);event.currentTarget.value='';}}/></div><div className="settings-row"><label htmlFor="custom-sent-sound">Add your own sent-message sound</label><input id="custom-sent-sound" type="file" accept="audio/*" onChange={e=>{void saveCustomSound('sent',e.currentTarget.files?.[0]);e.currentTarget.value=''}}/></div><div className="settings-row"><label htmlFor="custom-received-sound">Add your own received-message sound</label><input id="custom-received-sound" type="file" accept="audio/*" onChange={e=>{void saveCustomSound('received',e.currentTarget.files?.[0]);e.currentTarget.value=''}}/></div><div className="settings-row"><label htmlFor="group-post-tone">Group notification sound</label><select id="group-post-tone" value={groupSound} onChange={event=>{setGroupSound(event.target.value);localStorage.setItem('vicpro-group-sound',event.target.value);}}><option value="bell">Bell tones</option><option value="soft">Soft chime</option><option value="piano">Piano-style melody</option><option value="received">Received-message chime</option><option value="none">Silent</option>{customGroupName&&<option value="custom">Uploaded: {customGroupName}</option>}</select><button type="button" className="primary" onClick={()=>void previewSound('group')}>Preview group sound</button>{customGroupName&&<button type="button" className="secondary-action" onClick={()=>void removeCustomSound('group')}>Remove uploaded group sound</button>}</div><div className="settings-row"><label htmlFor="custom-group-sound">Upload a custom group notification sound</label><input id="custom-group-sound" type="file" accept="audio/*" onChange={event=>{void saveCustomSound('group',event.currentTarget.files?.[0]);event.currentTarget.value='';}}/></div><div className="settings-row"><div><b>System notifications</b><p className="muted">Allow alerts when VicPro Phone is running in the background.</p></div><button type="button" className="primary" onClick={()=>void enableSystemNotifications()}>{notificationsEnabled?'Notifications enabled':'Enable notifications'}</button></div><div className="settings-row"><div><b>Mute notifications</b><p className="muted">Silence message sounds, system notification banners and incoming call ringtones. In-app call alerts remain visible.</p></div><button type="button" className="primary" aria-pressed={notificationsMuted} onClick={toggleNotificationMute}>{notificationsMuted?'Unmute notifications':'Mute notifications'}</button></div><p className="muted">On Windows, closing the main window hides VicPro Phone in the notification area. The tray icon menu can reopen the app or quit it. Windows notification banners also depend on Windows Settings → System → Notifications allowing VicPro Phone. On Android and Chromebooks, install the website as an app and allow notifications in the browser or device settings. Web push after the website is fully closed still requires a push subscription and server sender.</p><div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close notifications</button></div></section>:tab==='assistant-settings'?<section className="settings-panel assistant-settings" aria-labelledby="assistant-settings-title"><div className="settings-heading"><div><h3 id="assistant-settings-title">VicPro AI Assistant settings</h3><p className="muted">Choose from the online speech services and device voices currently offered by your browser or operating system.</p></div></div><div className="settings-row assistant-voice-library"><div><b>Online neural voices</b><p className="muted">Choose cloud neural voices that work consistently in Microsoft Edge, Google Chrome, the Windows app and Android. Microsoft voices use the official Azure Speech service; Google voices use Google Cloud Text-to-Speech. These are separate from voices installed on your device or supplied by the current browser. The Windows app also lists voices exposed by Windows OneCore and SAPI speech systems; Narrator natural voices can appear when Windows exposes them to other applications. To install a Narrator natural voice, press Windows+Ctrl+N, open Add natural voices, install a voice, return to VicPro and refresh the voice catalogue. On Android, VicPro lists voices exposed by the selected system text-to-speech engine, including Google Speech Services when installed; TalkBack and other apps may use the same system engine. The website lists voices supplied by the current browser.</p><p className="muted">{onlineAssistantVoices.length?onlineAssistantVoices.length+' online voices are listed.':'The online voice catalogue has not loaded yet.'} {availableAssistantVoices.length+' voices supplied by your device or browser are also available.'}</p></div><div className="assistant-voice-controls"><label htmlFor="assistant-voice-language-filter">Choose language</label><select id="assistant-voice-language-filter" value={assistantVoiceLanguageFilter} onChange={event=>{setAssistantVoiceLanguageFilter(event.target.value);localStorage.setItem('vicpro-assistant-voice-language',event.target.value);}}>{assistantVoiceLanguageOptions.map(code=><option key={code} value={code}>{new Intl.DisplayNames([language],{type:'language'}).of(code)||code} ({code})</option>)}</select><label htmlFor="assistant-voice-choice">Select a voice</label><select id="assistant-voice-choice" aria-label="Select a VicPro AI voice" value={selectedAssistantVoice} onChange={event=>chooseAssistantVoiceForLanguage(event.target.value)}><option value="">Choose a voice for this language</option>{filteredOnlineAssistantVoices.length>0&&<optgroup label="Online neural voices — browser independent">{filteredOnlineAssistantVoices.map((voice:any)=>{const isGoogle=voice.provider==='google-cloud',isAzure=voice.provider==='microsoft-azure',prefix=isGoogle?'google:':isAzure?'azure:':'edge:',providerLabel=isGoogle?'Google Cloud TTS':isAzure?'Microsoft Azure Neural':'Other online provider';return <option key={prefix+voice.shortName} value={prefix+voice.shortName}>{voice.name} — {voice.gender} ({voice.locale}) · {providerLabel}</option>;})}</optgroup>}{filteredAssistantVoices.length>0&&<optgroup label="Windows, Android and browser voices">{filteredAssistantVoices.map(voice=><option key={voice.name+'::'+voice.lang} value={voice.name+'::'+voice.lang}>{voice.name} ({voice.lang}) — {voice.localService?'On this device':'Online speech service'}</option>)}</optgroup>}</select><div className="assistant-voice-actions"><button type="button" className="secondary-action" onClick={()=>void refreshAssistantVoices()}>Refresh voice catalogue</button><button type="button" className="secondary-action" onClick={previewSelectedAssistantVoice} disabled={!selectedAssistantVoice}>Preview selected voice</button></div><p className="muted assistant-voice-help" role="status" aria-live="polite">{onlineAssistantVoiceStatus}</p><p className="muted assistant-voice-help" role="status" aria-live="polite">{assistantVoiceStatus}</p><p className="muted assistant-voice-help">Cloud speech is generated by VicPro’s server, so the same selected Microsoft or Google voice can be used across Edge, Chrome, Windows and Android. Microsoft Edge’s built-in local voices appear only in Edge’s own browser list; Chrome’s local voices likewise appear only when Chrome exposes them. The installed desktop app can use voices installed on Windows, not a separate browser’s private voice list. Cloud providers require their own Supabase secrets and may incur provider usage charges.</p></div></div>
<div className="settings-row"><div><b>Cloud dictation for Windows and Android</b><p className="muted">When enabled, VicPro records your microphone until you press Stop, then sends that recording securely to Groq to turn it into text. The recording is not saved in VicPro. Speech-to-text usage may incur charges on the Groq account. This option is off until you enable it.</p></div><button type="button" className="settings-toggle" aria-pressed={assistantCloudDictationEnabled} onClick={()=>{const next=!assistantCloudDictationEnabled;if(next&&!window.confirm('Cloud dictation sends microphone recordings to Groq for transcription and may incur usage charges. Enable it for this VicPro account?'))return;setAssistantCloudDictationEnabled(next);const userId=session?.user?.id as string|undefined;if(userId)try{localStorage.setItem('vicpro-assistant-preferences:'+userId,JSON.stringify({voices:selectedAssistantVoices,voiceLanguage:assistantVoiceLanguageFilter,autoRead:assistantAutoRead,webAccess:assistantAutoWebSearch,autoSendDictation:assistantAutoSendDictation,cloudDictation:next}));}catch{}setAnnouncement(next?'Cloud dictation enabled. Windows and Android can record and transcribe speech after you press Stop.':'Cloud dictation disabled.');}}><span><b>Cloud dictation</b><small>{assistantCloudDictationEnabled?'On':'Off'}</small></span><strong>{assistantCloudDictationEnabled?'On':'Off'}</strong></button></div><div className="settings-row"><div><b>Automatically send after dictation stops</b><p className="muted">When enabled, pressing Stop sends the finished transcription straight to VicPro AI. Live words stay hidden while recording. Cancel discards the recording.</p></div><button type="button" className="settings-toggle" aria-pressed={assistantAutoSendDictation} onClick={()=>{const next=!assistantAutoSendDictation;setAssistantAutoSendDictation(next);setAnnouncement(next?'Automatic send after dictation is on. Press Stop to send the transcription to VicPro AI.':'Automatic send after dictation is off. Press Stop to review the message before sending.');}}><span><b>Automatic send</b><small>{assistantAutoSendDictation?'On':'Off'}</small></span><strong>{assistantAutoSendDictation?'On':'Off'}</strong></button></div><div className="settings-row"><div><b>Read answers aloud automatically</b><p className="muted">When enabled, VicPro AI Assistant starts reading each new answer after it arrives.</p></div><button type="button" className="primary" aria-pressed={assistantAutoRead} onClick={()=>{const next=!assistantAutoRead;setAssistantAutoRead(next);localStorage.setItem('vicpro-assistant-auto-read',String(next));speakStatus(next?'Automatic read-aloud enabled.':'Automatic read-aloud disabled.');}}>{assistantAutoRead?'Turn automatic read-aloud off':'Turn automatic read-aloud on'}</button></div><div className="settings-row"><div><b>Web access</b><p className="muted">When enabled, VicPro can search the web for current news, public information, specialised questions and facts that may have changed. Greetings, ordinary conversation, writing, translation and questions about VicPro Phone are answered directly without requiring a web search. You can also request a one-time search from the Chat menu.</p></div><button type="button" className="settings-toggle" aria-pressed={assistantAutoWebSearch} onClick={()=>{const next=!assistantAutoWebSearch;setAssistantAutoWebSearch(next);localStorage.setItem('vicpro-assistant-web-access',String(next));setAnnouncement(next?'Web access enabled. VicPro will search public information when the question needs current or specialised facts; ordinary greetings and conversation are answered directly.':'Web access disabled. VicPro will answer from its knowledge; you can still request a one-time search in the Chat menu.');}}><span><b>Automatically search the web</b><small>{assistantAutoWebSearch?'On':'Off'}</small></span><strong>{assistantAutoWebSearch?'On':'Off'}</strong></button></div><section className="settings-note assistant-storage" aria-labelledby="assistant-storage-title"><h4 id="assistant-storage-title">Storage</h4><p>VicPro AI stores chat history and feedback separately from Assistant preferences. Delete data removes only this account's AI chats and response feedback. It keeps selected voices, read-aloud settings and web-access settings. It does not delete ordinary VicPro messages or your account.</p><button type="button" className="secondary-action danger-action" disabled={assistantBusy||assistantLoadedFor!==session?.user?.id} onClick={clearAssistantData}><Trash2 aria-hidden="true"/> Delete data</button></section><div className="settings-bottom-actions"><button type="button" className="primary" onClick={saveAssistantVoiceSettings}>Save settings</button><button type="button" className="secondary-action" onClick={closeAssistantSettings}><X aria-hidden="true"/> Close settings</button></div></section>:tab==='group-settings'?<section className="settings-panel group-settings-panel" aria-labelledby="group-settings-title"><div className="settings-heading"><div><h3 id="group-settings-title">Group Settings</h3><p className="muted">{groupSettingsTarget?.title||'Selected group'} — manage this group’s notifications and preferences.</p></div></div>{groupSettingsTarget?<><section className="settings-note"><h4>Group notifications</h4><p className="muted">Mute or enable notifications for this group without changing other conversations.</p><button type="button" className="settings-toggle" aria-pressed={!!notificationMutes[groupSettingsTarget.id]} onClick={()=>void toggleConversationNotifications(groupSettingsTarget)}><span><b>Group notifications</b><small>{notificationMutes[groupSettingsTarget.id]?'Muted':'On'}</small></span><strong>{notificationMutes[groupSettingsTarget.id]?'Muted':'On'}</strong></button></section><section className="settings-note"><h4>Group notification sound</h4><label htmlFor="group-settings-sound">Sound used for group posts</label><select id="group-settings-sound" value={groupSound} onChange={event=>{setGroupSound(event.target.value);localStorage.setItem('vicpro-group-sound',event.target.value);}}><option value="bell">Bell tones</option><option value="soft">Soft chime</option><option value="piano">Piano-style melody</option><option value="received">Received-message chime</option><option value="none">Silent</option>{customGroupName&&<option value="custom">Uploaded: {customGroupName}</option>}</select><button type="button" className="secondary-action" onClick={()=>void previewSound('group')}>Preview group sound</button></section><section className="settings-note"><h4>Group actions</h4><button type="button" className="secondary-action" onClick={()=>{openPanel('chats');openGroupConversation(groupSettingsTarget);}}>Open group</button>{isGroupAdmin(groupSettingsTarget)&&<button type="button" className="secondary-action" onClick={()=>{setGroupRenameTarget(groupSettingsTarget);setGroupRenameDraft(groupSettingsTarget.title);}}>Rename group</button>}</section></>:<p className="muted">Choose a group first from Group menu.</p>}<section className="settings-note danger-account-section"><h4>Account</h4><p>Account deletion is managed in System Settings and requires typing DELETE before it can be confirmed.</p><button type="button" className="secondary-action danger-action" onClick={()=>{openPanel('system-settings');window.setTimeout(()=>document.getElementById('delete-account-confirm')?.focus(),100);}}>Delete account</button></section><div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close Group Settings</button></div></section>:tab==='groups'?<section className="groups-panel" aria-labelledby="groups-page-title"><header className="groups-hero"><div className="groups-hero-copy"><span className="eyebrow">YOUR COMMUNITIES</span><h3 id="groups-page-title">Groups</h3><p>Keep group conversations, shared posts and members together in one clear place.</p></div><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close</button><button type="button" className="primary groups-create-button" onClick={()=>{setGroupNameDraft('');setGroupSelection([]);setShowGroupContactPicker(false);setShowAddParticipants(true);}}><Plus aria-hidden="true"/> Create a group</button></header><div className="group-overview-grid"><article className="group-overview-card"><span>Groups you belong to</span><strong>{chats.filter(group=>group.is_group).length}</strong><small>Open a group to chat, read posts or manage members.</small></article><article className="group-overview-card"><span>Group conversations</span><strong>Shared</strong><small>Messages and posts stay inside their own group.</small></article><article className="group-overview-card"><span>Membership</span><strong>Up to 8</strong><small>The creator becomes administrator. Existing group rules remain in place.</small></article></div><section className="group-notification-card" aria-labelledby="group-notification-title"><div><h4 id="group-notification-title">Group post notifications</h4><p>Choose whether new group posts play a separate sound. Message and call notification settings remain separate.</p><label htmlFor="group-sound-choice">Group notification sound</label><select id="group-sound-choice" value={groupSound} onChange={event=>{setGroupSound(event.target.value);localStorage.setItem('vicpro-group-sound',event.target.value);}}><option value="bell">Bell tones</option><option value="soft">Soft chime</option><option value="piano">Piano-style melody</option><option value="received">Received-message chime</option><option value="none">Silent</option>{customGroupName&&<option value="custom">Uploaded: {customGroupName}</option>}</select><label htmlFor="group-notification-upload">Upload custom group sound (up to 8 MB)</label><input id="group-notification-upload" type="file" accept="audio/*" onChange={event=>{void saveCustomSound('group',event.currentTarget.files?.[0]);event.currentTarget.value='';}}/>{customGroupName&&<button type="button" className="secondary-action" onClick={()=>void removeCustomSound('group')}>Remove uploaded group sound</button>}<button type="button" className="secondary-action" onClick={()=>void previewSound('group')}>Preview group sound</button></div><button type="button" className="settings-toggle" aria-pressed={groupPostSoundEnabled} onClick={()=>{setGroupPostSoundEnabled(value=>{localStorage.setItem('vicpro-group-post-sound',String(!value));return !value;});}}><span><b>Post notification sound</b><small>{groupPostSoundEnabled?'On':'Off'} — select to change</small></span><strong>{groupPostSoundEnabled?'On':'Off'}</strong></button></section><section className="group-directory-panel" aria-labelledby="group-directory-title"><div className="group-directory-heading"><div><h4 id="group-directory-title">Your groups</h4><p>{chats.filter(group=>group.is_group).length} group{chats.filter(group=>group.is_group).length===1?'':'s'} in your conversations.</p></div><div className="group-search-field"><label htmlFor="group-search-input">Find a group</label><input id="group-search-input" type="search" placeholder="Search group names or recent activity" value={groupSearch} onChange={event=>setGroupSearch(event.target.value)}/></div></div>{chats.filter(group=>group.is_group&&(group.title+' '+(group.last_message||'')).toLowerCase().includes(groupSearch.trim().toLowerCase())).length?<div className="group-card-grid">{chats.filter(group=>group.is_group&&(group.title+' '+(group.last_message||'')).toLowerCase().includes(groupSearch.trim().toLowerCase())).map(group=><article className="group-card" key={group.id}><div className="group-card-heading"><span className="group-card-icon" aria-hidden="true"><Users/></span><div><h5>{group.title}</h5><small>{isGroupAdmin(group)?'You are the group administrator':'Group member'}</small></div></div><p className="group-card-activity"><b>Recent activity</b><span>{group.last_message||'No messages or posts yet.'}</span></p><div className="group-card-actions"><button type="button" className="primary" onClick={()=>openGroupConversation(group)}>Open group</button><button type="button" className="secondary-action" onClick={()=>{setGroupSettingsTarget(group);openPanel('group-settings');}}>Group settings</button>{isGroupAdmin(group)&&<button type="button" className="secondary-action" onClick={()=>{setGroupRenameTarget(group);setGroupRenameDraft(group.title);}}>Rename group</button>}</div></article>)}</div>:<div className="group-empty-state"><Users aria-hidden="true"/><h5>{groupSearch.trim()?'No matching groups':'Your group space is ready'}</h5><p>{groupSearch.trim()?'Try another group name or recent message.':'Create your first group to bring people together for shared messages, posts and conversations.'}</p>{!groupSearch.trim()&&<button type="button" className="primary" onClick={()=>{setGroupNameDraft('');setGroupSelection([]);setShowGroupContactPicker(false);setShowAddParticipants(true);}}>Create your first group</button>}</div>}</section><div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close group menu</button></div></section>:tab==='contacts'?<section className="directory" aria-label="Contact directory"><div className="settings-heading"><div><h3 id="contacts-panel-title">Add Contact</h3><p className="muted">Save your contacts here. You can also use saved contacts when adding people to a group.</p></div><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close</button></div><div className="searchbar"><Search aria-hidden="true"/><input aria-label="Search contacts by exact email address or phone number" type="search" placeholder="Search exact email or phone number" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>e.key==='Enter'&&findContacts()}/><button type="button" className="primary" onClick={findContacts}>Find</button></div><p className="muted">Find people by exact email address, phone number or VicPro ID. You can also save an email or phone number before the person joins VicPro. Messaging and internet calls work after the other person has a VicPro account.</p><button type="button" className="secondary-action" onClick={()=>{setTab('groups');setActive(null);setQuery('');}}><Users aria-hidden="true"/> Manage group members</button><div className="address-book-form" aria-labelledby="add-address-book-title"><h3 id="add-address-book-title">Add a contact</h3><label htmlFor="new-contact-name">Contact name</label><input id="new-contact-name" aria-label="Contact name" autoComplete="name" value={newContactName} onChange={e=>setNewContactName(e.target.value)} placeholder="Name"/><label htmlFor="new-contact-email">Email address</label><input id="new-contact-email" aria-label="Contact email address" type="email" autoComplete="email" value={newContactEmail} onChange={e=>setNewContactEmail(e.target.value)} placeholder="person@example.com"/><CountryPhoneField id="new-contact-phone" label={language==='sw'?'Nambari ya simu (si lazima)':'Phone number (optional)'} value={newContactPhone} onChange={setNewContactPhone} language={language}/><div className="address-book-actions"><button type="button" className="primary" disabled={busy} onClick={()=>void addAddressBookContact()}>Add to my contact list</button><button type="button" className="primary" disabled={busy} onClick={()=>void saveAddressBookContactAndClose()}>Save and Close</button><button type="button" className="secondary-action" disabled={busy} onClick={()=>void connectGoogleContacts()}>Import from Google Contacts</button></div><p className="muted">Google import asks your permission to read saved Google Contacts names, email addresses and phone numbers only. It does not read your Gmail inbox or message contents. Google setup is required.</p></div>{addressBookContacts.length>0&&<div className="address-book-list" aria-label="Your personal address book"><h3>Your address book</h3>{addressBookContacts.map(entry=><div className="contact-row" key={'entry-'+entry.id}><div className="avatar" aria-hidden="true">{initials(entry.display_name)}</div><div className="contact-info"><b>{entry.display_name}</b><small>{entry.email||entry.phone} · {entry.source==='google'?'Google Contacts':entry.linked_user_id?'VicPro contact':'Added manually'}</small></div>{entry.phone&&<button type="button" className="secondary-action" aria-label={'Call '+entry.display_name+' on their phone number'} onClick={()=>callContactPhone(String(entry.phone||''),entry.display_name)}>Call phone</button>}<button type="button" className="primary" disabled={busy} aria-label={'Find '+entry.display_name+' on VicPro'} onClick={()=>void openAddressBookContact(entry)}>Find on VicPro</button><button type="button" className="icon-button" aria-label={'Remove '+entry.display_name+' from your address book'} onClick={()=>void removeAddressBookContact(entry)}><Trash2 aria-hidden="true"/></button></div>)}</div>}{savedContacts.length>0&&<div className="saved-contacts" aria-label="Saved contacts"><h3>Saved contacts</h3>{savedContacts.map(c=><div className="contact-row" key={'saved-'+c.id}><div className="avatar" aria-hidden="true">{initials(c.display_name)}</div><div className="contact-info"><b>{c.display_name}</b><small>{c.email||c.phone||c.vicpro_id}</small></div><button type="button" className="primary" aria-label={'Open conversation with '+c.display_name} onClick={()=>openChat(c)}>Message</button>{c.phone&&<button type="button" className="secondary-action" aria-label={'Call '+c.display_name+' on their phone number'} onClick={()=>callContactPhone(String(c.phone||''),c.display_name)}>Call phone</button>}<button type="button" className="icon-button" aria-label={'Remove '+c.display_name+' from saved contacts'} onClick={()=>void removeSavedContact(c)}><Trash2 aria-hidden="true"/></button></div>)}</div>}<h3>Search results</h3>{contacts.map(c=><div className="contact-row" key={c.id}><div className="avatar" aria-hidden="true">{initials(c.display_name)}</div><div className="contact-info"><b>{c.display_name}</b><small>{c.email||c.phone}</small></div><button type="button" className="primary" aria-label={'Start a message with '+c.display_name} onClick={()=>openChat(c)}>Message</button>{c.phone&&<button type="button" className="secondary-action" aria-label={'Call '+c.display_name+' on their phone number'} onClick={()=>callContactPhone(String(c.phone||''),c.display_name)}>Call phone</button>}{!savedContacts.some(saved=>saved.id===c.id)&&<button type="button" className="icon-button" aria-label={'Save '+c.display_name+' to contacts'} onClick={()=>void saveContact(c)}><Plus aria-hidden="true"/></button>}</div>)}<div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close contacts</button></div></section>:tab==='calls'?<section className="settings-panel call-history-panel" aria-label="Recent calls"><h3>Call history</h3><p className="muted">Missed and recent internet calls appear here.</p>{callHistory.map(record=>{const chat=chats.find(item=>item.id===record.conversation_id);return <div className="call-history-row" key={record.call_id}><div><b>{record.status==='missed'&&record.callee_id===session.user.id?'Missed call':record.status==='rejected'?'Declined call':record.kind+' call'} · {chat?.title||'VicPro contact'}</b><small>{new Date(record.started_at).toLocaleString()}</small></div>{chat&&<button type="button" className="primary" onClick={()=>{setTab('chats');setInboxView('all');setActive(chat);void loadMessages(chat);}}>Open chat</button>}</div>;})}{!callHistory.length&&<p>No calls have been recorded yet.</p>}<div className="settings-bottom-actions"><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close call history</button></div></section>:<div className={'messaging '+(active?'conversation-open':'inbox-open')}><section className="chat-list" aria-label="Inbox and conversations">
 <div className="list-heading"><b>Chats</b><div className="list-heading-actions"><button type="button" className="icon-button" aria-label="Create a group chat" title="Create a group chat" onClick={()=>{setGroupNameDraft('');setGroupSelection([]);setShowGroupContactPicker(false);setShowAddParticipants(true);}}><Users aria-hidden="true"/></button><button type="button" className="icon-button" aria-label="Message yourself" onClick={openSelfChat}><UserRound aria-hidden="true"/></button><button type="button" className="icon-button" aria-label="Start a new chat" title="Start a new chat" onClick={openStartNewChat}><Plus aria-hidden="true"/></button></div></div>
 <div className="inbox-tabs" role="tablist" aria-label="Conversation filters">
  <button type="button" role="tab" aria-selected={inboxView==='all'} className={inboxView==='all'?'selected':''} onClick={()=>setInboxView('all')}>All</button>
  <button type="button" role="tab" aria-selected={inboxView==='unread'} className={inboxView==='unread'?'selected':''} onClick={()=>setInboxView('unread')}>Unread <span>{unreadTotal}</span></button>
  <button type="button" role="tab" aria-selected={inboxView==='favorites'} className={inboxView==='favorites'?'selected':''} onClick={()=>setInboxView('favorites')}>Favorites</button>
  <button type="button" role="tab" aria-selected={inboxView==='groups'} className={inboxView==='groups'?'selected':''} onClick={()=>setInboxView('groups')}>Groups</button>
 </div>
 <div className="searchbar compact"><Search aria-hidden="true"/><input id="conversation-search" aria-label="Search conversations" type="search" placeholder="Search chats and messages" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={event=>{if(event.key==='ArrowDown'&&filtered.length){event.preventDefault();document.getElementById('chat-open-'+filtered[0].id)?.focus();}}}/></div>
 {filtered.map(c=><div className="chat-item-row" role="group" aria-label={'Conversation with '+c.title} key={c.id}>
  <button type="button" id={'chat-open-'+c.id} aria-pressed={active?.id===c.id} className={'chat-item chat-open-button '+(active?.id===c.id?'chosen':'')} onClick={()=>{setActive(c);setInboxView('all');void markConversationRead(c.id);void loadMessages(c);}} onKeyDown={event=>handleChatListKeyDown(event,c,'open')}>
   <div className="avatar">{c.is_group?<Users aria-hidden="true"/>:initials(c.title)}</div><div className="chat-preview"><b>{c.title}</b><small>{c.last_message||'Start a conversation'}</small></div>{(c.unread||0)>0&&<span className="unread-count" aria-label={c.unread+' unread messages'}>{c.unread}</span>}<span className="chat-time">{c.updated_at?new Date(c.updated_at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):''}</span><span className="chat-open-label">Open chat</span>
  </button>
  {!c.is_group&&<button type="button" id={'chat-status-'+c.id} className="chat-status-button" aria-label={'View status for '+c.title} onClick={()=>void openContactStatuses(c)} onKeyDown={event=>handleChatListKeyDown(event,c,'status')}>View status</button>}
 </div>)}
 {!filtered.length&&inboxView==='unread'&&<div className="list-empty">You are all caught up. There are no unread messages.<button type="button" onClick={()=>setInboxView('all')}>Open all chats</button></div>}
 {!filtered.length&&inboxView==='favorites'&&<div className="list-empty">No favorite chats yet. Open a conversation and choose Add to favorites.</div>}
 {!filtered.length&&inboxView==='groups'&&<div className="list-empty">No group chats yet. Use Create a group chat to start one.<button type="button" onClick={()=>{setGroupNameDraft('');setGroupSelection([]);setShowGroupContactPicker(false);setShowAddParticipants(true);}}>Create a group</button></div>}
 {!filtered.length&&inboxView==='all'&&<div className="list-empty">No conversations yet.<button type="button" onClick={()=>setTab('contacts')}>Find someone to message</button></div>}
 <div className="inbox-bottom-actions"><button type="button" className="secondary-action" onClick={closePanel}><X aria-hidden="true"/> Close conversations</button></div>
 </section><section ref={conversationRegionRef} tabIndex={active?0:-1} className="conversation" aria-label={active?'Conversation with '+active.title:'Conversation panel'}>{active?<><div className="conversation-head"><button type="button" className="back-to-inbox" aria-label="Close chat and return to Messages" title="Close chat" onClick={closeActiveConversation}>×</button><div className={'avatar '+(active.is_group?'group-avatar':'')}>{active.is_group?<Users aria-hidden="true"/>:initials(active.title)}</div><div><b>{active.title}</b>{active.is_group&&<small className="group-conversation-note">Shared group chat · Messages and posts are visible to group members.</small>}<div className="conversation-group-controls"><button type="button" className="secondary-action conversation-mute-button" aria-pressed={!!notificationMutes[active.id]} aria-label={(notificationMutes[active.id]?'Unmute notifications for ':'Mute notifications for ')+active.title} onClick={()=>void toggleConversationNotifications(active)}>{notificationMutes[active.id]?<Volume2 aria-hidden="true"/>:<VolumeX aria-hidden="true"/>}{notificationMutes[active.id]?'Unmute':'Mute notifications'}</button>{active.is_group&&<button type="button" className="secondary-action" onClick={()=>{setGroupManagerOpen(true);setGroupManageMode('menu');setGroupMemberSelection([]);void loadGroupMembers(active);}}>Group info and settings</button>}</div>{!active.is_group&&<small className="peer-presence" role="status" aria-live="polite" aria-atomic="true"><i aria-hidden="true" className={'tiny-dot '+(peerOnline===true?'online':peerOnline===false?'offline':'checking')}/>{peerOnline===true?'Active now':peerOnline===false?'Offline':'Checking online status'}</small>}{active.other?.email&&<small className="conversation-email">Email: {active.other.email}</small>}</div>{active.other?.id&&<div className="call-actions"><button type="button" title="Voice call" aria-label={'Start voice call with '+active.title} onClick={()=>startCall('voice')}><Phone aria-hidden="true"/></button><button type="button" title="Video call" aria-label={'Start video call with '+active.title} onClick={()=>startCall('video')}><Video aria-hidden="true"/></button></div>}</div><div className="messages" role="log" aria-label={'Messages with '+active.title} aria-live="polite" aria-relevant="additions">
 {messages.map(m=><div className={'message '+(m.sender_id===session.user.id?'mine':'')} key={m.id}><div className="bubble">
  <span className="sr-only">{m.sender_id===session.user.id?'You wrote: ':active.title+' wrote: '}</span>
  {m.reply_to_message_id&&<div className="quoted-message"><b>Replying to</b><span>{messages.find(item=>item.id===m.reply_to_message_id)?.body||'Previous message'}</span></div>}
  {m.forwarded_from_message_id&&<span className="forwarded-message-label">Forwarded</span>}
  {m.message_type==='post'&&<span className="group-post-label">Group post</span>}{m.message_type==='comment'&&<span className="group-comment-label">Comment on a group post</span>}{renderLinkedMessageBody(m.body)}
  {m.attachment&&<div className="message-attachment">
   {m.attachment.mime_type.startsWith('image/')&&m.attachment.signedUrl&&<img src={m.attachment.signedUrl} alt={'Image attachment: '+m.attachment.file_name}/>}
   {m.attachment.mime_type.startsWith('audio/')&&<div className="message-inline-media" role="group" aria-label={m.sender_id===session.user.id?'Voice message you sent':'Voice message from '+active.title}>
    <b>{m.sender_id===session.user.id?'Your voice message':'Voice message from '+active.title}</b>
    {m.attachment.view_once&&m.sender_id!==session.user.id&&!m.attachment.signedUrl&&!m.attachment.viewed_at&&<button type="button" className="view-once-play" onClick={()=>void openViewOnceVoiceMessage(m.id)}>Play voice message once</button>}
    {m.attachment.view_once&&m.sender_id!==session.user.id&&m.attachment.viewed_at&&!m.attachment.signedUrl&&<span className="view-once-expired">This voice message has already been played.</span>}
    {m.attachment.signedUrl&&<>
     <audio ref={element=>{voiceMessageAudioRefs.current[m.id]=element;}} controls preload="metadata" src={m.attachment.signedUrl} aria-label={'Play voice message from '+(m.sender_id===session.user.id?'you':active.title)+': '+m.attachment.file_name} onEnded={m.attachment.view_once&&m.sender_id!==session.user.id?()=>finishViewOnceAudio(m.id):undefined} onError={()=>{setMessages(old=>old.map(item=>item.id===m.id&&item.attachment?{...item,attachment:{...item.attachment,playbackError:'The player could not start. Refresh the playback link and try again.'}}:item));speakStatus('This voice message could not start. Choose Retry playback to refresh its link.');}}/>
     <label className="voice-speed-control">Playback speed <select aria-label={'Playback speed for '+m.attachment.file_name} defaultValue="1" onChange={event=>{const player=voiceMessageAudioRefs.current[m.id];if(player)player.playbackRate=Number(event.target.value);}}><option value="0.75">0.75x</option><option value="1">1x</option><option value="1.25">1.25x</option><option value="1.5">1.5x</option><option value="2">2x</option></select></label>
     {m.attachment.playbackError&&<button type="button" className="secondary-action" onClick={()=>void retryAttachmentPlayback(m.id)}>Retry playback</button>}
    </>}
    {!m.attachment.signedUrl&&!(m.attachment.view_once&&m.sender_id!==session.user.id)&&<div className="attachment-retry"><span className="attachment-summary">{m.attachment.playbackError==='This message has expired.'?'This voice message has expired.':m.attachment.playbackError?'Playback could not connect. You can try again.':'Preparing the voice message for playback.'}</span>{m.attachment.playbackError!=='This message has expired.'&&<button type="button" className="secondary-action" onClick={()=>void retryAttachmentPlayback(m.id)}>Play voice message</button>}</div>}
   </div>}
   {m.attachment.mime_type.startsWith('video/')&&<div className="message-inline-media" role="group" aria-label={'Video message from '+(m.sender_id===session.user.id?'you':active.title)}>
    <b>{m.sender_id===session.user.id?'Your video':'Video from '+active.title}: {m.attachment.file_name}</b>
    {m.attachment.signedUrl?<><video controls preload="metadata" src={m.attachment.signedUrl} aria-label={'Play video from '+(m.sender_id===session.user.id?'you':active.title)+': '+m.attachment.file_name} onError={()=>{setMessages(old=>old.map(item=>item.id===m.id&&item.attachment?{...item,attachment:{...item.attachment,playbackError:'The video player could not start. Refresh the playback link and try again.'}}:item));speakStatus('This video could not start. Choose Retry playback to refresh its link.');}}/><a href={m.attachment.signedUrl} target="_blank" rel="noopener noreferrer">Open video in a new tab</a></>:<div className="attachment-retry"><span className="attachment-summary">{m.attachment.playbackError==='This message has expired.'?'This video has expired.':m.attachment.playbackError?'Video playback could not connect. You can try again.':'Preparing the video for playback.'}</span>{m.attachment.playbackError!=='This message has expired.'&&<button type="button" className="secondary-action" onClick={()=>void retryAttachmentPlayback(m.id)}>Play video</button>}</div>}{m.attachment.signedUrl&&m.attachment.playbackError&&<button type="button" className="secondary-action" onClick={()=>void retryAttachmentPlayback(m.id)}>Retry playback</button>}
   </div>}
  </div>}
  {(messageReactions[m.id]||[]).length>0&&<div className="reaction-list" aria-label="Message reactions">{(messageReactions[m.id]||[]).map(reaction=><span key={reaction.id} aria-label={reaction.emoji+' reaction'}>{reaction.emoji}</span>)}</div>}
  {m.message_type==='post'&&active.is_group&&<div className="group-post-actions"><button type="button" onClick={()=>void chooseMessageReaction(m.id,'👍')}>Like post</button><button type="button" onClick={()=>{setReplyTo(m);messageInputRef.current?.focus();speakStatus('Commenting on group post. Message field focused.');}}>Comment on post</button><button type="button" onClick={()=>{setForwardingMessage(m);setForwardSearch('');}}>Share post</button></div>}
  <div className="message-footer"><time dateTime={m.created_at}>{new Date(m.created_at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</time></div>
  {m.sender_id===session.user.id&&<div className="message-status" role="status" aria-live="polite" aria-atomic="true">{!m.receipts?.length?'Sent':m.receipts.length===1?(m.receipts[0].read_at?'Read at '+new Date(m.receipts[0].read_at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):m.receipts[0].delivered_at?'Delivered at '+new Date(m.receipts[0].delivered_at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):'Sent · Not read yet'):m.receipts.every(receipt=>receipt.read_at)?'Read by everyone':m.receipts.some(receipt=>receipt.read_at)?'Read by '+m.receipts.filter(receipt=>receipt.read_at).length+' of '+m.receipts.length:m.receipts.some(receipt=>receipt.delivered_at)?'Delivered to '+m.receipts.filter(receipt=>receipt.delivered_at).length+' of '+m.receipts.length:'Sent · Waiting for delivery'}</div>}
  <div className="message-context-area">
   <button ref={element=>{messageMenuButtonRefs.current[m.id]=element;}} type="button" className="message-context-trigger" aria-haspopup="menu" aria-expanded={messageMenuFor===m.id} aria-controls={'message-context-menu-'+m.id} aria-label={'Open message context menu for '+(m.body||m.attachment?.file_name||'attachment').slice(0,80)} onClick={()=>{setMessageMenuFor(current=>current===m.id?null:m.id);setReactingTo(null);}}>
    <MoreHorizontal aria-hidden="true"/> <span>Message options</span>
   </button>
   {messageMenuFor===m.id&&<div ref={messageContextMenuRef} id={'message-context-menu-'+m.id} className="message-context-menu" role="menu" aria-label="Message context menu" onKeyDown={event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setMessageMenuFor(null);setReactingTo(null);window.setTimeout(()=>messageMenuButtonRefs.current[m.id]?.focus(),0);return;}
    const target=event.target;
    if(target instanceof HTMLElement&&['AUDIO','VIDEO','SELECT'].includes(target.tagName))return;
    if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
     const items=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'));
     if(!items.length)return;
     event.preventDefault();
     const current=items.indexOf(document.activeElement as HTMLButtonElement);
     const next=event.key==='Home'?0:event.key==='End'?items.length-1:event.key==='ArrowDown'?(current+1+items.length)%items.length:(current-1+items.length)%items.length;
     items[next]?.focus();
    }else if(event.key==='Tab'){window.setTimeout(()=>{setMessageMenuFor(null);setReactingTo(null);},0);}
   }}>
    <button type="button" role="menuitem" onClick={()=>{setReplyTo(m);setMessageMenuFor(null);setReactingTo(null);messageInputRef.current?.focus();setAnnouncement(m.message_type==='post'?'Commenting on group post.':'Replying to message.');speakStatus(m.message_type==='post'?'Commenting on group post.':'Replying to message.');}}>{m.message_type==='post'?'Comment on post':'Reply to message'}</button>
    <button type="button" role="menuitem" onClick={()=>void copyMessageText(m)}>Copy message</button>
    <button type="button" role="menuitem" disabled={!!m.attachment?.view_once} onClick={()=>{setForwardingMessage(m);setForwardSearch('');setMessageMenuFor(null);}}>Forward message</button>
    <button type="button" role="menuitem" aria-expanded={reactingTo===m.id} onClick={()=>{setReactingTo(current=>current===m.id?null:m.id);setMoreReactionsFor(null);setReactionSearch('');}}>React to message</button>
    {reactingTo===m.id&&<div className="message-menu-reactions" role="group" aria-label="Choose a reaction">
     {messageQuickReactions.map(emoji=><button type="button" role="menuitem" key={emoji} aria-label={'React with '+emoji} onClick={()=>void chooseMessageReaction(m.id,emoji)}>{emoji}</button>)}
     <button type="button" role="menuitem" aria-label="More emojis" onClick={()=>{setMoreReactionsFor(m.id);setReactionSearch('');}}>More emojis</button>
     {moreReactionsFor===m.id&&<div className="message-more-emojis" role="group" aria-label="Search and choose an emoji">
      <label htmlFor={'message-emoji-search-'+m.id}>Search all emojis</label>
      <input id={'message-emoji-search-'+m.id} type="search" value={reactionSearch} placeholder="Type an emoji name" onChange={event=>setReactionSearch(event.target.value)} onKeyDown={event=>{if(event.key==='ArrowDown'||(event.key==='Tab'&&!event.shiftKey)||event.key==='Enter'){const first=event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[role="option"]');if(first){event.preventDefault();event.stopPropagation();first.focus();}else if(event.key==='ArrowDown'||event.key==='Enter'){event.preventDefault();event.stopPropagation();speakStatus('No matching emojis.');}}else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setMoreReactionsFor(null);}}}/>
      <p className="emoji-result-count" role="status" aria-live="polite" aria-atomic="true">{filteredReactionEmojis.length} matching emojis. Use the up and down arrows to choose one, then press Enter.</p>
      <div className="message-more-emojis-grid" role="listbox" aria-label="Emoji search results" onKeyDown={event=>{
       if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
       const options=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'));
       if(!options.length)return;
       event.preventDefault();event.stopPropagation();
       const current=options.indexOf(document.activeElement as HTMLButtonElement);
       const next=event.key==='Home'?0:event.key==='End'?options.length-1:event.key==='ArrowDown'?(current+1+options.length)%options.length:(current-1+options.length)%options.length;
       options[next]?.focus();
      }}>
       {filteredReactionEmojis.map((item,index)=><button type="button" role="option" key={item.emoji+'-'+index} aria-label={item.name+' reaction'} onClick={()=>void chooseMessageReaction(m.id,item.emoji)}>{item.emoji} <span>{item.name}</span></button>)}
      </div>
     </div>}
    </div>}
    {m.attachment&&!m.attachment.view_once&&<button type="button" role="menuitem" onClick={()=>void downloadMessageAttachment(m)}><Download size={15} aria-hidden="true"/> Download {m.attachment.mime_type.startsWith('audio/')||m.attachment.mime_type.startsWith('video/')||m.attachment.mime_type.startsWith('image/')?'media':'file'}: {m.attachment.file_name}</button>}
    <button type="button" role="menuitem" onClick={()=>void deleteMessageForMe(m)}>Delete for me</button>
    {m.sender_id===session.user.id&&<button type="button" role="menuitem" onClick={()=>void deleteMessageForEveryone(m)}>Delete for everyone</button>}
    <button type="button" role="menuitem" aria-pressed={assistantReadingKey===('chat-message-'+m.id)&&assistantSpeechStatus!=='idle'} disabled={!m.body?.trim()} onClick={()=>readAssistantAnswer(m.body,'chat-message-'+m.id)}>{assistantReadingKey===('chat-message-'+m.id)&&assistantSpeechStatus==='speaking'?'Pause reading aloud':assistantReadingKey===('chat-message-'+m.id)&&assistantSpeechStatus==='paused'?'Resume reading aloud':'Read aloud'}</button>
   </div>}
  </div>
 </div></div>)}
 {!messages.length&&<div className="empty-state"><MessageCircle size={34}/><h3>Say hello</h3><p>Your conversation starts here.</p></div>}
</div><div className="composer-wrap">{replyTo&&<div className="reply-preview" role="status"><div><b>{replyTo.message_type==='post'?'Commenting on group post':'Replying to '+(replyTo.sender_id===session.user.id?'your message':active.title)}</b><span>{replyTo.body}</span></div><button type="button" aria-label="Cancel reply" onClick={()=>setReplyTo(null)}><X aria-hidden="true"/></button></div>}<input ref={fileInputRef} type="file" hidden aria-label="Choose attachment file" onChange={e=>{
 const file=e.target.files?.[0]||null;
 setError('');
 if(file&&file.size>MAX_ATTACHMENT_BYTES){
  setAttachmentFile(null);
  const message='This file is '+(file.size/1024/1024).toFixed(1)+' MB. VicPro Phone supports files up to 50 MB on the current Free plan. Compress it or choose a smaller file.';
  setError(message);setAnnouncement(message);speakStatus(message);e.target.value='';
  attachButtonRef.current?.focus();return;
 }
 setAttachmentFile(file);
 if(file)setAnnouncement('Attachment selected: '+file.name+'. Maximum file size is 50 MB. Press Send message to upload and send it.');
 attachButtonRef.current?.focus();
}}/><div className="composer">{attachmentFile&&<div className="attachment-ready" role="status"><Paperclip size={14}/><span>{attachmentFile.name}</span><button type="button" aria-label="Remove selected attachment" onClick={()=>setAttachmentFile(null)}><X size={14}/></button></div>}{active.is_group&&<button type="button" className={'post-compose-toggle '+(groupPostMode?'selected':'')} aria-pressed={groupPostMode} onClick={()=>{setGroupPostMode(value=>!value);speakStatus(groupPostMode?'Group post mode off.':'Group post mode on. Your next message and attachment will be published to everyone in the group.');}}>{groupPostMode?'Cancel group post':'Create a group post'}</button>}{!active.is_group&&<button type="button" className="secondary-action contact-info-composer-button" aria-label={'Contact info for '+active.title} onClick={()=>void openContactInfo(active)}><UserRound aria-hidden="true"/> Contact info</button>}<button ref={attachButtonRef} type="button" className="attach" aria-label="Attach a file or contact" aria-expanded={showAttachMenu} onClick={()=>{setShowEmojiPicker(false);setShowAttachMenu(v=>!v);}}><Paperclip aria-hidden="true"/></button><button ref={emojiButtonRef} type="button" className="attach" aria-label="Open emoji picker" aria-expanded={showEmojiPicker} onClick={()=>{setShowAttachMenu(false);setShowEmojiPicker(v=>!v);}}><Smile aria-hidden="true"/></button><input ref={messageInputRef} aria-label={groupPostMode?'Group post for '+active.title:'Message to '+active.title} placeholder={groupPostMode?'Write a post for everyone…':'Write a message…'} value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(enterToSend&&e.key==='Enter'&&!e.shiftKey){e.preventDefault();void send();}else if(!enterToSend&&e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();void send();}}}/><button type="button" className="send" aria-label={sending?'Uploading attachment, '+uploadProgress+' percent complete':groupPostMode?'Publish group post':'Send message'} aria-busy={sending} disabled={sending||(!draft.trim()&&!attachmentFile)} onClick={()=>void send()}><Send aria-hidden="true"/></button></div>{showAttachMenu&&<div className="attachment-menu" role="dialog" aria-label="Choose attachment type"><button type="button" onClick={()=>chooseAttachment(".pdf,.doc,.docx,.txt,.rtf,.xls,.xlsx,.ppt,.pptx,.csv") }><FileText/> Documents</button><button type="button" onClick={()=>chooseAttachment("image/*")}><ImageIcon/> Images</button><button type="button" onClick={()=>chooseAttachment("audio/*,video/*")}><FileVideo/> Audio and video</button><button type="button" onClick={()=>chooseAttachment("*/*")}><Paperclip/> All supported files</button><button type="button" onClick={()=>{setShowAttachMenu(false);setShowShareContact(true);}}><ContactRound/> Share a contact card</button></div>}{showEmojiPicker&&<div className="emoji-picker" role="dialog" aria-label="Choose an emoji" onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();setShowEmojiPicker(false);emojiButtonRef.current?.focus();}else if(e.key==="Tab"&&!e.shiftKey){const buttons=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>(".emoji-grid button"));if(buttons.length&&e.target===buttons[buttons.length-1]){e.preventDefault();setShowEmojiPicker(false);messageInputRef.current?.focus();}}}}><div className="emoji-picker-head"><label htmlFor="emoji-search">Search emojis</label><input id="emoji-search" type="search" value={emojiSearch} onChange={e=>setEmojiSearch(e.target.value)} placeholder="Search emoji names"/><button type="button" aria-label="Close emoji picker" onClick={()=>setShowEmojiPicker(false)}><X size={14}/></button></div><div className="emoji-grid">{allReactionEmojis.filter(item=>!emojiSearch||item.name.includes(emojiSearch.toLowerCase())).map(item=><button key={item.emoji} type="button" aria-label={'Insert '+item.name} onClick={()=>appendEmoji(item.emoji)}>{item.emoji}</button>)}</div><p>Choose an emoji to insert it into your message.</p></div>}<div className="chat-bottom-actions">{isRecording?<><button type="button" className="secondary-action" aria-label="Cancel recording" onClick={()=>stopVoiceRecording(true)}>Cancel recording</button><button type="button" className="secondary-action" aria-label={isVoicePaused?'Resume recording':'Pause recording'} onClick={pauseOrResumeVoiceRecording}>{isVoicePaused?'Resume recording':'Pause recording'}</button><button type="button" className="recording-stop" aria-label="Stop recording and preview" onClick={()=>stopVoiceRecording(false)}>Stop recording</button></>:!voiceDraft?<button type="button" className="secondary-action" aria-label="Start voice message recording" onClick={()=>void startVoiceRecording()}><Mic aria-hidden="true"/> Voice message</button>:<span className="voice-draft-ready" role="status">Voice recording ready to preview and send</span>}</div><button type="button" className="secondary-action close-chat-bottom" onClick={closeActiveConversation}><X aria-hidden="true"/> Close chat</button>{voiceDraft&&<div className="voice-draft-panel" role="region" aria-label="Voice message preview" aria-live="polite"><b>Preview your voice message</b><audio ref={voicePreviewRef} controls preload="metadata" src={voiceDraft.url} aria-label="Recorded voice message preview"/><label className="voice-speed-control">Playback speed <select aria-label="Voice preview playback speed" value={String(voicePlaybackRate)} onChange={event=>{const rate=Number(event.target.value);setVoicePlaybackRate(rate);if(voicePreviewRef.current)voicePreviewRef.current.playbackRate=rate;}}><option value="0.75">0.75x</option><option value="1">1x</option><option value="1.25">1.25x</option><option value="1.5">1.5x</option><option value="2">2x</option></select></label><button type="button" className="voice-view-once-option" aria-pressed={voiceDraftViewOnce} onClick={()=>setVoiceDraftViewOnce(value=>!value)}>View once: {voiceDraftViewOnce?'On':'Off'}</button><div className="voice-draft-actions"><button type="button" className="primary" disabled={sending} onClick={()=>void send(voiceDraft.file,'Voice message',voiceDraftViewOnce)}>{sending?'Sending voice message…':'Send voice message'}</button><button type="button" className="secondary-action" disabled={sending} onClick={clearVoiceDraft}>Cancel voice note</button></div></div>}</div></>:<div className="empty-state welcome"><div className="welcome-icon"><MessageCircle/></div><h3>Your world, one conversation away.</h3><p>Choose a conversation or find someone by their email address or phone number.</p><button type="button" className="primary" onClick={()=>setTab('contacts')}><Plus size={17}/> Find a contact</button></div>}</section></div>}</div></main>{contactToSave&&<div className="help-overlay"><section className="help-dialog contact-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="contact-confirm-title"><div className="help-dialog-head"><h2 id="contact-confirm-title">Add {contactToSave.display_name} to contacts</h2><button type="button" className="icon-button" aria-label="Cancel adding contact" onClick={()=>setContactToSave(null)}>×</button></div><p>Review the name and email address. A phone number is optional.</p><label htmlFor="conversation-contact-name">Contact name</label><input id="conversation-contact-name" autoFocus readOnly value={contactToSave.display_name||''}/><label htmlFor="conversation-contact-email">Email address</label><input id="conversation-contact-email" readOnly value={contactToSave.email||'Email address not available'}/><CountryPhoneField id="conversation-contact-phone" label={language==='sw'?'Nambari ya simu (si lazima)':'Phone number (optional)'} value={contactPhoneDraft} onChange={setContactPhoneDraft} language={language}/><div className="participant-actions"><button type="button" className="secondary-action" disabled={busy} onClick={()=>void saveConversationContact(false)}>Save without phone number</button><button type="button" className="primary" disabled={busy||!contactPhoneDraft.trim()} onClick={()=>void saveConversationContact(true)}>Save with phone number</button></div></section></div>}{contactInfoTarget&&<div className="help-overlay"><section className="help-dialog contact-info-dialog" role="dialog" aria-modal="true" aria-labelledby="contact-info-title">
 <div className="help-dialog-head"><h2 id="contact-info-title">Contact info</h2><button type="button" className="icon-button" aria-label="Close contact info" autoFocus onClick={()=>setContactInfoTarget(null)}>×</button></div>
 {contactInfoLoading?<p role="status">Loading contact information…</p>:<><div className="contact-info-profile">
  <div className="contact-info-avatar">{contactInfoData?.avatar_url?<img src={contactInfoData.avatar_url} alt={'Profile picture of '+(contactInfoData.display_name||contactInfoTarget.title)}/>:<span>{initials(contactInfoData?.display_name||contactInfoTarget.title)}</span>}</div>
  <h3>{contactInfoData?.display_name||contactInfoTarget.title}</h3>
  <p>{contactInfoData?.about||'This person has not added About information, or it is hidden by their privacy settings.'}</p>
 </div>
 <dl className="contact-info-details">
  <div><dt>Name</dt><dd>{contactInfoData?.display_name||contactInfoTarget.title}</dd></div>
  <div><dt>Email</dt><dd>{contactInfoData?.email||'Not available'}</dd></div>
  <div><dt>Phone</dt><dd>{contactInfoData?.phone||'Not available'}</dd></div>
  <div><dt>VicPro ID</dt><dd>{contactInfoData?.vicpro_id||'Not available'}</dd></div>
  <div><dt>Last seen</dt><dd>{peerOnline===true?'Active now':contactInfoData?.last_seen_at?formatContactLastSeen(contactInfoData.last_seen_at):'Hidden or unavailable under this person’s privacy settings'}</dd></div>
 </dl>
 <div className="contact-info-actions" role="group" aria-label="Contact actions">
  {contactInfoData?.phone&&<button type="button" className="primary" aria-label={'Call '+(contactInfoData.display_name||contactInfoTarget.title)+' on their phone number'} onClick={()=>callContactPhone(String(contactInfoData.phone),contactInfoData.display_name||contactInfoTarget.title)}>Call phone</button>}
  <button type="button" className="secondary-action" onClick={()=>{setContactInfoTarget(null);openPanel('chat-settings');}}><Settings aria-hidden="true"/> Chat settings and disappearing messages</button>
  <button type="button" className="secondary-action" aria-pressed={favoriteChatIds.includes(contactInfoTarget.id)} onClick={()=>toggleFavoriteChat(contactInfoTarget)}>{favoriteChatIds.includes(contactInfoTarget.id)?'Remove from favorites':'Add to favorites'}</button>
  <button type="button" className="secondary-action" aria-pressed={!!notificationMutes[contactInfoTarget.id]} onClick={()=>void toggleConversationNotifications(contactInfoTarget)}>{notificationMutes[contactInfoTarget.id]?'Unmute notifications':'Mute notifications'}</button>
  <button type="button" className="secondary-action" onClick={()=>void openContactStatuses(contactInfoTarget)}>View status</button>
  <button type="button" className="secondary-action" disabled={contactInfoBusy} onClick={()=>void toggleContactBlock()}>{contactInfoBusy?'Please wait…':contactInfoBlocked?'Unblock contact':'Block contact'}</button>
  <button type="button" className="secondary-action danger-action" onClick={()=>{setContactReportOpen(value=>!value);setContactReportReason('');}}>{contactReportOpen?'Cancel report':'Report contact'}</button>
 </div>
 {contactReportOpen&&<form onSubmit={event=>{event.preventDefault();void submitContactReport();}} className="contact-report-form"><label htmlFor="contact-report-reason">Reason for reporting this contact</label><textarea id="contact-report-reason" rows={4} maxLength={500} value={contactReportReason} onChange={event=>setContactReportReason(event.target.value)} placeholder="Describe the problem (3–500 characters)"/><button type="submit" className="primary" disabled={contactInfoBusy||contactReportReason.trim().length<3}>{contactInfoBusy?'Submitting…':'Submit report'}</button></form>}
 </>}
 <div className="participant-actions"><button type="button" className="secondary-action" onClick={()=>setContactInfoTarget(null)}>Close contact info</button></div>
</section></div>}
{statusViewerTarget&&<div className="help-overlay"><section className="help-dialog status-viewer-dialog" role="dialog" aria-modal="true" aria-labelledby="status-viewer-title">
 <div className="help-dialog-head"><h2 id="status-viewer-title">Status updates from {statusViewerTarget.title}</h2><button type="button" className="icon-button" aria-label="Close status viewer" autoFocus onClick={()=>setStatusViewerTarget(null)}>×</button></div>
 {statusViewerLoading?<p role="status">Loading status updates…</p>:statusViewerItems.map(item=><article className="contact-status-item" key={item.id}>
  <p className="muted">{new Date(item.created_at).toLocaleString()}</p>
  {item.status_type==='text'&&<p>{item.text_content}</p>}
  {item.status_type==='image'&&item.signedUrl&&<img src={item.signedUrl} alt={'Status image shared by '+statusViewerTarget.title}/>}
  {item.status_type==='video'&&item.signedUrl&&<video controls playsInline preload="metadata" aria-label={'Status video shared by '+statusViewerTarget.title} src={item.signedUrl}/>}
  {item.status_type!=='text'&&!item.signedUrl&&<p>Media preview is not available.</p>}
 </article>)}
</section></div>}
{forwardingMessage&&<div className="help-overlay"><section className="help-dialog forward-dialog" role="dialog" aria-modal="true" aria-labelledby="forward-title"><div className="help-dialog-head"><h2 id="forward-title">Forward message</h2><button type="button" className="icon-button" aria-label="Cancel forwarding" onClick={()=>setForwardingMessage(null)}>×</button></div><p>Choose a conversation or a saved contact to receive this message.</p><p className="forward-preview">{forwardingMessage.body||forwardingMessage.attachment?.file_name||'Attachment'}</p><label htmlFor="forward-search">Search recipients</label><input id="forward-search" autoFocus type="search" value={forwardSearch} onChange={event=>setForwardSearch(event.target.value)} placeholder="Search by name, email or conversation"/><div className="forward-recipient-list" role="list" aria-label="Forward message recipients">{chats.filter(chat=>(chat.title+' '+(chat.other?.email||'')).toLowerCase().includes(forwardSearch.toLowerCase())).map(chat=><button type="button" role="listitem" key={'forward-chat-'+chat.id} disabled={busy} onClick={()=>void forwardMessageToConversation(forwardingMessage,chat.id)}><b>{chat.title}</b><small>{chat.other?.email||'Conversation'}</small></button>)}{savedContacts.filter(person=>!chats.some(chat=>chat.other?.id===person.id)&&(person.display_name+' '+(person.email||'')).toLowerCase().includes(forwardSearch.toLowerCase())).map(person=><button type="button" role="listitem" key={'forward-contact-'+person.id} disabled={busy} onClick={()=>void forwardMessageToContact(forwardingMessage,person)}><b>{person.display_name}</b><small>{person.email||person.phone||'Saved contact'}</small></button>)}</div>{!chats.length&&!savedContacts.length&&<p>No conversations or saved contacts are available yet.</p>}</section></div>}{showShortcuts&&<div className="help-overlay"><section className="help-dialog" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title"><div className="help-dialog-head"><h2 id="shortcuts-title">Keyboard shortcuts</h2><button type="button" className="icon-button" aria-label="Close keyboard shortcuts" onClick={()=>setShowShortcuts(false)}>×</button></div><p>VicPro registers modifier-based shortcuts only. Plain letters are not intercepted, so NVDA Browse Mode and ordinary typing remain available.</p><dl className="shortcut-list"><div><dt>Ctrl + Alt + V</dt><dd>In an open conversation, press once for a voice call; press twice quickly for a video call</dd></div><div><dt>Ctrl + Alt + E</dt><dd>End an active call</dd></div><div><dt>Ctrl + Alt + Enter</dt><dd>Answer an incoming call</dd></div><div><dt>Ctrl + Alt + Backspace</dt><dd>Decline an incoming call</dd></div><div><dt>Ctrl + Alt + M</dt><dd>Mute or unmute the microphone during a call</dd></div><div><dt>Ctrl + Alt + C</dt><dd>Turn your camera on or off during a video call</dd></div><div><dt>Ctrl + Alt + Shift + M</dt><dd>Focus the message field in an open conversation</dd></div><div><dt>Ctrl + Alt + A</dt><dd>Open Start a new chat</dd></div><div><dt>Ctrl + Alt + D</dt><dd>Open Start a new chat from an open conversation</dd></div><div><dt>Ctrl + Alt + S</dt><dd>Start or stop screen sharing during a video call</dd></div><div><dt>F1 / Ctrl + /</dt><dd>Open this shortcut guide</dd></div><div><dt>Escape</dt><dd>Close the Account menu or current panel; in a call, end or decline the call</dd></div></dl><p className="help-note">Only the modifier combinations above are registered. Plain letters are left alone for NVDA Browse Mode and normal typing. The buttons remain available as alternatives. Press Escape to close the Account menu or return from a page. Closing the Windows window hides the app in the tray; Quit exits it.</p><button type="button" className="primary" onClick={()=>setShowShortcuts(false)}>Close help</button></section></div>}{showAddParticipants&&<div className="help-overlay"><section className="help-dialog participant-dialog" role="dialog" aria-modal="true" aria-labelledby="participants-title"><div className="help-dialog-head"><h2 id="participants-title">Create a new group</h2><button type="button" className="icon-button" aria-label="Close create group" onClick={()=>{setShowAddParticipants(false);setGroupSelection([]);setGroupNameDraft('');setShowGroupContactPicker(false);}}>×</button></div><form className="group-create-form" onSubmit={event=>{event.preventDefault();void createGroupConversation();}}><label htmlFor="new-group-name">Group name</label><input id="new-group-name" autoFocus value={groupNameDraft} maxLength={120} onChange={event=>setGroupNameDraft(event.target.value)} placeholder="Enter a name for this group" required/><div className="group-create-member-row"><button type="button" className="secondary-action" aria-expanded={showGroupContactPicker} onClick={()=>setShowGroupContactPicker(value=>!value)}>Add contacts</button><span role="status">{groupSelection.length} selected</span></div>{showGroupContactPicker&&<div className="participant-options" role="group" aria-label="Select group contacts">{savedContacts.map(person=><label className="participant-option" key={person.id}><input type="checkbox" checked={groupSelection.includes(person.id)} onChange={event=>setGroupSelection(old=>event.target.checked?(old.includes(person.id)?old:[...old,person.id]):old.filter(id=>id!==person.id))}/><span><b>{person.display_name}</b><small>{person.vicpro_id||person.email||person.phone||'VicPro contact'}</small></span></label>)}{!savedContacts.length&&<p>No saved contacts yet. Save registered VicPro users in Contacts first.</p>}</div>}<p id="group-create-help">Enter a group name and select at least one saved VicPro contact. You will be the group administrator. Groups support up to eight people including you. {!savedContacts.length&&<button type="button" className="text-button" onClick={()=>{setShowAddParticipants(false);setTab('contacts');setQuery('');}}>Open Contacts to add someone</button>}</p><div className="participant-actions"><button type="button" className="secondary-action" onClick={()=>{setShowAddParticipants(false);setTab('groups');}}>Cancel</button><button type="submit" className="primary" disabled={busy} aria-describedby="group-create-help">Create group</button></div></form></section></div>}{groupManagerOpen&&active?.is_group&&<div className="help-overlay"><section className="help-dialog participant-dialog group-manager-dialog" role="dialog" aria-modal="true" aria-labelledby="group-manager-title"><div className="help-dialog-head"><h2 id="group-manager-title">Group options for {active.title}</h2><button type="button" className="icon-button" aria-label="Close group options" autoFocus onClick={()=>{setGroupManagerOpen(false);setGroupManageMode('menu');}}>×</button></div>{groupManageMode==='menu'&&<><p>Administrator: {groupMembers.find(person=>person.is_admin)?.display_name||'Group creator'}. {isGroupAdmin(active)?'You can manage group membership and settings.':'You can report this group or its members.'}</p>{isGroupAdmin(active)&&<div className="group-manager-sections"><section className="group-manager-section" aria-labelledby="group-members-actions-title"><h3 id="group-members-actions-title">Membership and access</h3><p>Add people, or remove and block members who should no longer participate.</p><div className="group-manager-actions"><button type="button" onClick={()=>setGroupManageMode('add')}>Add members</button><button type="button" onClick={()=>{setGroupManageMode('remove');setGroupMemberSelection([]);}}>Remove members</button><button type="button" onClick={()=>{setGroupManageMode('block');setGroupMemberSelection([]);}}>Block members</button></div></section><section className="group-manager-section" aria-labelledby="group-details-actions-title"><h3 id="group-details-actions-title">Group details</h3><p>Change this group’s name or open its settings.</p><div className="group-manager-actions"><button type="button" onClick={()=>{setGroupRenameTarget(active);setGroupRenameDraft(active.title);setGroupManagerOpen(false);}}>Rename group</button><button type="button" onClick={()=>{setGroupManagerOpen(false);setGroupSettingsTarget(active);openPanel('group-settings');}}>Group Settings</button></div></section></div>}<h3>Group members</h3><div className="participant-options" role="list" aria-label="Group members">{groupMembers.map(person=><div className="participant-option group-member-row" role="listitem" key={person.id}><span><b>{person.display_name}{person.is_admin?' (Administrator)':''}</b><small>{person.vicpro_id||person.email||person.phone||'VicPro member'}</small></span><button type="button" className="secondary-action" disabled={person.is_admin} onClick={()=>{setGroupReportTarget(person.id);setGroupReportReason('');setGroupManageMode('report');}}>Report</button></div>)}</div><button type="button" className="secondary-action" onClick={()=>{setGroupReportTarget(null);setGroupReportReason('');setGroupManageMode('create-report');}}>Report this group</button><button type="button" className="secondary-action" onClick={()=>setGroupPostSoundEnabled(value=>{localStorage.setItem('vicpro-group-post-sound',String(!value));return !value;})}>Group post sound: {groupPostSoundEnabled?'On':'Off'}</button></>}{groupManageMode==='add'&&<><h3>Add members</h3><button type="button" className="secondary-action" onClick={()=>{setGroupManageMode('select-add');setGroupMemberSelection([]);}}>From my contacts</button><button type="button" className="secondary-action" onClick={()=>{setGroupManageMode('direct-add');setGroupContactQuery('');setGroupContactResults([]);}}>Add new contact</button></>}{groupManageMode==='select-add'&&<><h3>Add from my contacts</h3><p>Select contacts to add individually, or add all your saved contacts.</p><div className="participant-options" role="group" aria-label="Select contacts to add">{savedContacts.map(person=><label className="participant-option" key={person.id}><input type="checkbox" checked={groupMemberSelection.includes(person.id)} onChange={event=>setGroupMemberSelection(old=>event.target.checked?[...old,person.id]:old.filter(id=>id!==person.id))}/><span><b>{person.display_name}</b><small>{person.email||person.phone||'Saved contact'}</small></span></label>)}</div><div className="participant-actions"><button type="button" className="secondary-action" onClick={()=>setGroupManageMode('add')}>Back</button><button type="button" className="secondary-action" disabled={busy||!savedContacts.length} onClick={()=>void addGroupMemberIds(savedContacts.map(person=>person.id))}>Add all contacts</button><button type="button" className="primary" disabled={busy||!groupMemberSelection.length} onClick={()=>void addGroupMemberIds(groupMemberSelection)}>Add selected</button></div></>}{groupManageMode==='direct-add'&&<><h3>Add a new contact directly</h3><p>Enter the registered VicPro email address or full international phone number.</p><label htmlFor="group-direct-contact">Email address or phone number</label><input id="group-direct-contact" autoFocus value={groupContactQuery} onChange={event=>setGroupContactQuery(event.target.value)} placeholder="Name, email address or phone number"/><button type="button" className="primary" disabled={!groupContactQuery.trim()} onClick={()=>void findGroupContact()}>Find contact</button><div className="participant-options" role="list" aria-label="Matching registered contacts">{groupContactResults.map(person=><div className="participant-option group-member-row" role="listitem" key={person.id}><span><b>{person.display_name}</b><small>{person.email||person.phone||person.vicpro_id||'VicPro user'}</small></span><button type="button" className="primary" disabled={busy} onClick={()=>void addGroupMemberIds([person.id])}>Add</button></div>)}</div><button type="button" className="secondary-action" onClick={()=>setGroupManageMode('add')}>Back</button></>}{(groupManageMode==='remove'||groupManageMode==='block')&&<><h3>{groupManageMode==='remove'?'Delete members':'Block members'}</h3><p>Select one or more members, or choose the all action. The group administrator cannot remove or block their own account.</p><div className="participant-options" role="group" aria-label={groupManageMode==='remove'?'Select contacts to delete':'Select contacts to block'}>{groupMembers.filter(person=>!person.is_admin).map(person=><label className="participant-option" key={person.id}><input type="checkbox" checked={groupMemberSelection.includes(person.id)} onChange={event=>setGroupMemberSelection(old=>event.target.checked?[...old,person.id]:old.filter(id=>id!==person.id))}/><span><b>{person.display_name}</b><small>{person.email||person.phone||person.vicpro_id||'Group member'}</small></span></label>)}</div><div className="participant-actions"><button type="button" className="secondary-action" onClick={()=>setGroupManageMode('menu')}>Back</button>{groupManageMode==='remove'?<><button type="button" className="secondary-action" disabled={busy||!groupMembers.some(person=>!person.is_admin)} onClick={()=>void removeGroupMemberIds([],true)}>Delete all</button><button type="button" className="primary" disabled={busy||!groupMemberSelection.length} onClick={()=>void removeGroupMemberIds(groupMemberSelection,false)}>Delete selected</button></>:<><button type="button" className="secondary-action" disabled={busy||!groupMembers.some(person=>!person.is_admin)} onClick={()=>void blockGroupMemberIds([],true)}>Block all</button><button type="button" className="primary" disabled={busy||!groupMemberSelection.length} onClick={()=>void blockGroupMemberIds(groupMemberSelection,false)}>Block selected</button></>}</div></>}{(groupManageMode==='report'||groupManageMode==='create-report')&&<><h3>{groupManageMode==='report'?'Report group member':'Report this group'}</h3><label htmlFor="group-report-reason">Reason for report</label><textarea id="group-report-reason" autoFocus value={groupReportReason} onChange={event=>setGroupReportReason(event.target.value)} rows={4} maxLength={500} placeholder="Describe the problem or concern"/><div className="participant-actions"><button type="button" className="secondary-action" onClick={()=>setGroupManageMode('menu')}>Cancel</button><button type="button" className="primary" disabled={groupReportReason.trim().length<3} onClick={()=>void reportGroupContent(groupManageMode==='report'?groupReportTarget:null)}>Submit report</button></div></>}</section></div>}{groupRenameTarget&&<div className="help-overlay"><section className="help-dialog" role="dialog" aria-modal="true" aria-labelledby="rename-group-title"><div className="help-dialog-head"><h2 id="rename-group-title">Rename group</h2><button type="button" className="icon-button" aria-label="Close rename group" autoFocus onClick={()=>setGroupRenameTarget(null)}>×</button></div><form onSubmit={event=>{event.preventDefault();void renameGroup(groupRenameTarget,groupRenameDraft);}}><label htmlFor="rename-group-name">New group name</label><input id="rename-group-name" autoFocus value={groupRenameDraft} maxLength={120} onChange={event=>setGroupRenameDraft(event.target.value)} required/><div className="participant-actions"><button type="button" className="secondary-action" onClick={()=>setGroupRenameTarget(null)}>Cancel</button><button type="submit" className="primary" disabled={!groupRenameDraft.trim()}>Save name</button></div></form></section></div>}{showShareContact&&<div className="help-overlay"><section className="help-dialog" role="dialog" aria-modal="true" aria-labelledby="share-contact-title"><div className="help-dialog-head"><h2 id="share-contact-title">Share a contact card</h2><button type="button" className="icon-button" aria-label="Close contact card" onClick={()=>setShowShareContact(false)}>×</button></div><label htmlFor="share-contact-name">Contact name</label><input id="share-contact-name" value={shareContactName} onChange={e=>setShareContactName(e.target.value)} autoComplete="name"/><label htmlFor="share-contact-details">Email address or phone number</label><input id="share-contact-details" value={shareContactDetails} onChange={e=>setShareContactDetails(e.target.value)} placeholder="Name, email address or phone number"/><button type="button" className="primary" disabled={!shareContactName.trim()||!shareContactDetails.trim()} onClick={()=>void sendSharedContact()}>Send contact card</button></section></div>}{incoming&&<div className="incoming" role="alertdialog" aria-modal="true" aria-labelledby="incoming-call-title" aria-describedby="incoming-call-description"><div className="avatar">{initials('Call')}</div><div><b id="incoming-call-title">Incoming {incoming.kind||'voice'} call{incoming.test?' test':''}</b><small id="incoming-call-description">{incoming.test?'This is your local ringtone and answer test.':'Someone is calling you. Answer or decline the call.'}</small></div><button type="button" className="primary" ref={answerCallButton} onClick={acceptCall}>Answer call</button><button type="button" className="decline" onClick={declineCall}>Decline call</button></div>}{call&&<div className="call-overlay" role="dialog" aria-modal="true" aria-labelledby="call-dialog-title"><h2 id="call-dialog-title" className="sr-only">{call==='video'?'Video call':'Voice call'} with {active?.title||'contact'}</h2>{callNetworkLabel&&<p className="call-network-status" role="status" aria-live="polite">{callNetworkLabel}</p>}<div className="call-top"><span><i/> {callState||'Call in progress'}</span><button type="button" aria-label="End call" onClick={()=>endCall()}><PhoneOff aria-hidden="true"/></button></div><audio ref={remoteAudio} autoPlay className="sr-only" aria-label="Audio from the other caller"/>{speakerBlocked&&<button type="button" className="enable-speaker-audio" onClick={()=>void enableRemoteAudio()}>Enable speaker audio</button>}<div className="video-stage"><video ref={remoteVideo} autoPlay muted playsInline aria-label="Video from the other caller"/><video className="local-video" ref={localVideo} autoPlay muted playsInline aria-label="Your camera preview"/>{call==='voice'&&<div className="voice-avatar"><Phone size={38}/><h2>{active?.title||'VicPro call'}</h2><p>{callState}</p></div>}</div><div className="call-controls"><button type="button" aria-label="Share screen" title={screenSharing?'Stop screen sharing':'Share screen'} onClick={()=>screenSharing?void stopScreenShare():void startScreenShare()}><MonitorUp aria-hidden="true"/></button><button type="button" aria-label="Mute or unmute microphone" onClick={()=>toggleMicrophone()}><Mic aria-hidden="true"/></button><button type="button" aria-label={speakerMuted?'Turn speaker audio on':'Mute speaker audio'} onClick={()=>toggleSpeaker()}>{speakerMuted?<VolumeX aria-hidden="true"/>:<Volume2 aria-hidden="true"/>}</button><button type="button" aria-label="Turn camera on or off" onClick={()=>{if(localStream.current){const t=localStream.current.getVideoTracks()[0];if(t){t.enabled=!t.enabled;setAnnouncement(t.enabled?'Camera on':'Camera off');}}}}><Camera aria-hidden="true"/></button><button type="button" ref={endCallButton} className="hangup" aria-label="End call" onClick={()=>void endCall()}><PhoneOff aria-hidden="true"/></button></div></div>}</div>;
}