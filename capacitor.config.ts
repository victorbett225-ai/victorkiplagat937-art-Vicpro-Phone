import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.vicpro.phone',
  appName: 'VicPro Phone',
  webDir: 'dist',
  android: {
    allowMixedContent: false
  }
};

export default config;
