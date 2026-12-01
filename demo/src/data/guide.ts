/** Short, contextual explanations. Shown behind small info icons, never as blocks of text. */
export const GUIDE = {
  'home-pipelines': { title: 'Your Pipelines', body: 'The communities you already belong to. Open one to see its people, updates, and opportunities.' },
  'home-help': { title: 'Ways to help', body: 'Open requests from people in your Pipelines. Helping earns karma once the other person confirms it was useful.' },
  'home-activity': { title: 'Recent activity', body: 'What is happening across all of your Pipelines. Tap anyone to see their profile and who can introduce you.' },
  'tab-updates': { title: 'Updates', body: 'Members ask for advice, introductions, and referrals here. Offer help and earn karma when it is confirmed.' },
  'tab-members': { title: 'People', body: 'Everyone in this Pipeline, recommended first. Tap a profile to message them or ask a mutual connection for an introduction.' },
  'tab-opportunities': { title: 'Opportunities', body: 'Referrals, coffee chats, and internships that members are offering, each linked to the person behind it.' },
  search: { title: 'Find a way in', body: 'Search people, companies, and industries. Pipeline lights up a route through confirmed connections, shared Pipelines, and your private answers. Searching is always free; asking for an introduction costs karma, refunded if it falls through.' },
  profile: { title: 'Profiles', body: 'See what you have in common and who can introduce you. Introductions come from people who already know you both.' },
  notices: { title: 'Notifications', body: 'Replies, introductions, and karma confirmations land here.' },
  discover: { title: 'Discover', body: 'Pipelines connected to people you already know. Joining one opens its members up to your search.' },
  balance: { title: 'Karma balance', body: 'Karma balance is what you have available to spend. It is private to you and says nothing about how generous you are.' },
  lifetime: { title: 'Lifetime karma earned', body: 'Lifetime karma earned reflects your contributions to the Pipeline community. It never goes down when you spend karma, and it is public on your profile.' },
  funding: { title: 'Covered by your university', body: 'Your university buys karma to sponsor your networking. It pays the people who help you, so your own balance stays put, and what you earn by helping is yours to keep.' },
  karma: { title: 'About karma', body: 'Karma rewards help that someone confirms was useful. It is not about followers, likes, or how often you post.' },
} as const;
export type GuideId = keyof typeof GUIDE;

export const PAGE_TIPS = {
  home: 'Your communities live here. Open a card to step into one, or search to find a way to anyone.',
  pipeline: 'This is one community. Switch between updates, people, and opportunities. Requests marked Help are ways to earn karma.',
} as const;
