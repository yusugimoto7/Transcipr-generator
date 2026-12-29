// The policies every person agrees to before using the app, and the two of YouTube's and Google's
// that apply because the app uploads to YouTube and reads YouTube's data through its API (Hamed,
// Dec 29 2026: the YouTube API compliance review). The texts themselves live on sugimotovisa.com.
// TERMS_VERSION goes up when the texts change in a way people must agree to again.

export const TERMS_VERSION = 1;

// Labels are pairs, read with L() when drawn.
export const LEGAL_LINKS = [
  { key: "privacy", href: "https://sugimotovisa.com/en/privacy-policy/", label: ["سیاست حریم خصوصی", "Privacy Policy"] },
  { key: "terms", href: "https://sugimotovisa.com/en/topic-engine-terms/", label: ["شرایط استفاده", "Terms"] },
  { key: "yt-terms", href: "https://www.youtube.com/t/terms", label: ["شرایط خدمات یوتیوب", "YouTube Terms of Service"] },
  { key: "google-privacy", href: "http://www.google.com/policies/privacy", label: ["سیاست حریم خصوصی گوگل", "Google Privacy Policy"] },
];

export const COMMUNITY_GUIDELINES = "https://www.youtube.com/howyoutubeworks/policies/community-guidelines/";

export function hasAgreed(u) {
  return !!(u && u.terms && u.terms.at && u.terms.version >= TERMS_VERSION);
}
