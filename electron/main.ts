import { app, BrowserWindow, shell, Menu } from 'electron'; import path from 'node:path';
function createWindow(){ const win=new BrowserWindow({width:1380,height:900,minWidth:980,minHeight:680,backgroundColor:'#0b1020',title:'VicPro Phone',webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}}); if(app.isPackaged) win.loadFile(path.join(__dirname,'../dist/index.html')); else win.loadURL('http://127.0.0.1:5173'); win.webContents.setWindowOpenHandler(({url})=>{if(url.startsWith('https:')) shell.openExternal(url); return {action:'deny'};}); }
function createAppMenu(){
 const template:Electron.MenuItemConstructorOptions[]=[
  {label:'File',submenu:[{role:'quit',label:'Exit VicPro Phone'}]},
  {label:'View',submenu:[
   {role:'zoomIn',label:'Zoom in'},
   {role:'zoomOut',label:'Zoom out'},
   {role:'resetZoom',label:'Reset zoom'},
   {type:'separator'},
   {role:'togglefullscreen',label:'Toggle full screen'}
  ]},
  {label:'Help',submenu:[
   {label:'Accessibility guide',click:()=>shell.openExternal('https://github.com/victorbett225-ai/victorkiplagat937-art-Vicpro-Phone/blob/main/docs/ACCESSIBILITY.md')},
   {label:'Project on GitHub',click:()=>shell.openExternal('https://github.com/victorbett225-ai/victorkiplagat937-art-Vicpro-Phone')}
  ]}
 ];
 Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
app.whenReady().then(()=>{createAppMenu();createWindow(); app.on('activate',()=>{if(BrowserWindow.getAllWindows().length===0) createWindow();});}); app.on('window-all-closed',()=>{if(process.platform!=='darwin') app.quit();});