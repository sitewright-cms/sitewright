import type { SocialProviderId } from '@sitewright/schema';
import { apifySocial } from './apify.js';
import { brightDataSocial } from './brightdata.js';
import type { SocialProvider } from './types.js';

/** Every provider that reads social channels, by id. Each reads Facebook, Instagram and LinkedIn alike. */
export const SOCIAL_PROVIDERS: Readonly<Record<SocialProviderId, SocialProvider>> = {
  brightdata: brightDataSocial,
  apify: apifySocial,
};
