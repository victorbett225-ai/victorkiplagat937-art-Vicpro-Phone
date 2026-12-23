import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const manifestPath = 'android/app/src/main/AndroidManifest.xml';
if (!existsSync(manifestPath)) {
  throw new Error('Capacitor did not generate the Android manifest at ' + manifestPath);
}

let manifest = await readFile(manifestPath, 'utf8');
const permissions = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.VIBRATE'
];
const feature = '<uses-feature android:name="android.hardware.camera" android:required="false" />';
const root = manifest.match(/<manifest\\b[^>]*>/);
if (!root) throw new Error('Android manifest root element was not found.');
const additions = [];
for (const permission of permissions) {
  const shortName = permission.split('.').at(-1);
  if (!manifest.includes('android:name="' + permission + '"')) {
    additions.push('    <uses-permission android:name="' + permission + '" />');
  }
}
if (!manifest.includes('android.hardware.camera')) additions.push('    ' + feature);
if (additions.length) {
  manifest = manifest.replace(root[0], root[0] + '\\n' + additions.join('\\n'));
  await writeFile(manifestPath, manifest, 'utf8');
}
console.log('Android app permissions and optional camera feature are configured.');
