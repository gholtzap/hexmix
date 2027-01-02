// The sites the recoloring score is measured on. `held` sites are never looked at while improving
// the engine; they show whether an improvement works on pages it wasn't made for.
export const sites: Record<string, string> = {
  stripe: 'https://stripe.com', linear: 'https://linear.app', vercel: 'https://vercel.com', github: 'https://github.com', tailwind: 'https://tailwindcss.com',
  shadcn: 'https://ui.shadcn.com', wikipedia: 'https://en.wikipedia.org/wiki/Color', hn: 'https://news.ycombinator.com', bbc: 'https://www.bbc.com/news', python: 'https://www.python.org',
  mozilla: 'https://www.mozilla.org/en-US/', mdn: 'https://developer.mozilla.org/en-US/', notion: 'https://www.notion.com', figma: 'https://www.figma.com', apple: 'https://www.apple.com',
  craigslist: 'https://www.craigslist.org', devto: 'https://dev.to', airbnb: 'https://www.airbnb.com', supabase: 'https://supabase.com', duolingo: 'https://www.duolingo.com',
  lux: 'https://luxagent.dev', youtube: 'https://www.youtube.com', reddit: 'https://www.reddit.com', amazon: 'https://www.amazon.com', nytimes: 'https://www.nytimes.com',
  verge: 'https://www.theverge.com', microsoft: 'https://www.microsoft.com/en-us', google: 'https://www.google.com', stackoverflow: 'https://stackoverflow.com/questions', npm: 'https://www.npmjs.com',
  react: 'https://react.dev', nextjs: 'https://nextjs.org', shopify: 'https://www.shopify.com', spotify: 'https://www.spotify.com/us/', netflix: 'https://www.netflix.com',
  cloudflare: 'https://www.cloudflare.com', openai: 'https://openai.com', anthropic: 'https://www.anthropic.com', medium: 'https://medium.com', etsy: 'https://www.etsy.com',
  ikea: 'https://www.ikea.com/us/en/', nasa: 'https://www.nasa.gov', govuk: 'https://www.gov.uk', w3: 'https://www.w3.org', appledev: 'https://developer.apple.com',
  twitch: 'https://www.twitch.tv', producthunt: 'https://www.producthunt.com', dropbox: 'https://www.dropbox.com', slack: 'https://slack.com', espn: 'https://www.espn.com',
  groq: 'https://groq.com', convex: 'https://www.convex.dev', devin: 'https://devin.ai', resend: 'https://resend.com', railway: 'https://railway.com',
  astro: 'https://astro.build', svelte: 'https://svelte.dev', vue: 'https://vuejs.org', rust: 'https://www.rust-lang.org', go: 'https://go.dev',
  arstechnica: 'https://arstechnica.com', guardian: 'https://www.theguardian.com/us', npr: 'https://www.npr.org', weather: 'https://www.weather.gov', usps: 'https://www.usps.com',
  target: 'https://www.target.com', allbirds: 'https://www.allbirds.com', zillow: 'https://www.zillow.com', kickstarter: 'https://www.kickstarter.com', archive: 'https://archive.org',
  gitlab: 'https://about.gitlab.com', digitalocean: 'https://www.digitalocean.com', mailchimp: 'https://mailchimp.com', asana: 'https://asana.com', lobsters: 'https://lobste.rs',
};
export const held: Record<string, string> = {
  hubspot: 'https://www.hubspot.com', intercom: 'https://www.intercom.com', zoom: 'https://www.zoom.com', webflow: 'https://webflow.com', framer: 'https://www.framer.com',
  postgres: 'https://www.postgresql.org', django: 'https://www.djangoproject.com', laravel: 'https://laravel.com', kubernetes: 'https://kubernetes.io', docker: 'https://www.docker.com',
  wired: 'https://www.wired.com', apnews: 'https://apnews.com', nature: 'https://www.nature.com', arxiv: 'https://arxiv.org',
  nhs: 'https://www.nhs.uk', irs: 'https://www.irs.gov', mit: 'https://www.mit.edu', khan: 'https://www.khanacademy.org', goodreads: 'https://www.goodreads.com',
  booking: 'https://www.booking.com', letterboxd: 'https://letterboxd.com',
  steam: 'https://store.steampowered.com', wordpress: 'https://wordpress.org', bandcamp: 'https://bandcamp.com', codepen: 'https://codepen.io', sentry: 'https://sentry.io',
};
/** Photos with so few colors that the scorer takes them for artwork, each looked at by a person. Add one only after looking at it. */
export const checkedPhotos = [
  'https://www.nasa.gov/wp-content/uploads/2026/12/2027wts-header.png', // The Moon on a black sky.
];
