import { InstalledAppInfo } from '../../modules/guardian-blocker';

export type AppGroupId = 'social' | 'video' | 'shopping' | 'games';

export interface AppGroupSpec {
  id: AppGroupId;
  label: string;
  icon: 'forum' | 'play-circle-outline' | 'shopping-bag' | 'sports-esports';
  packages: string[];
  labelKeywords: string[];
}

export const APP_GROUPS: AppGroupSpec[] = [
  {
    id: 'social',
    label: 'Social',
    icon: 'forum',
    packages: [
      'com.instagram.android',
      'com.zhiliaoapp.musically',
      'com.ss.android.ugc.trill',
      'com.twitter.android',
      'com.facebook.katana',
      'com.facebook.orca',
      'com.snapchat.android',
      'com.reddit.frontpage',
      'com.instagram.barcelona',
      'com.pinterest',
      'com.linkedin.android',
      'com.tumblr',
    ],
    labelKeywords: [
      'instagram',
      'tiktok',
      'snapchat',
      'reddit',
      'threads',
      'facebook',
      'pinterest',
    ],
  },
  {
    id: 'video',
    label: 'Video',
    icon: 'play-circle-outline',
    packages: [
      'com.google.android.youtube',
      'com.netflix.mediaclient',
      'com.amazon.avod.thirdpartyclient',
      'in.startv.hotstar',
      'com.disney.disneyplus',
      'tv.twitch.android.app',
      'com.vimeo.android.videoapp',
      'com.mxtech.videoplayer.ad',
    ],
    labelKeywords: ['youtube', 'netflix', 'prime video', 'hotstar', 'twitch', 'disney+'],
  },
  {
    id: 'shopping',
    label: 'Shopping',
    icon: 'shopping-bag',
    packages: [
      'com.amazon.mShop.android.shopping',
      'in.amazon.mShop.android.shopping',
      'com.flipkart.android',
      'com.myntra.android',
      'com.meesho.supply',
      'com.einnovation.temu',
      'com.alibaba.aliexpresshd',
      'com.ebay.mobile',
    ],
    labelKeywords: ['amazon shopping', 'flipkart', 'myntra', 'meesho', 'temu', 'shein'],
  },
  {
    id: 'games',
    label: 'Games',
    icon: 'sports-esports',
    packages: [
      'com.supercell.clashroyale',
      'com.supercell.clashofclans',
      'com.supercell.brawlstars',
      'com.king.candycrushsaga',
      'com.innersloth.spacemafia',
      'com.roblox.client',
      'com.tencent.ig',
      'com.pubg.imobile',
      'com.dts.freefireth',
      'com.chess',
    ],
    labelKeywords: ['clash', 'pubg', 'bgmi', 'roblox', 'candy crush', 'free fire', 'brawl'],
  },
];

export function appBelongsToGroup(
  app: InstalledAppInfo,
  group: AppGroupSpec
): boolean {
  if (group.packages.includes(app.packageName)) return true;
  const lowerLabel = app.label.toLowerCase();
  const lowerPkg = app.packageName.toLowerCase();
  return group.labelKeywords.some(
    (kw) => lowerLabel.includes(kw) || lowerPkg.includes(kw)
  );
}
