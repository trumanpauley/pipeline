// The Pipeline Challenge: the one place that decides how karma is earned and shown.
// Change a weight here and the leaderboard and the "How does karma work?" list update; the
// database is not involved. The database only reports verified counts (migration 023).
//
// Karma is an experimental measure of community engagement and contribution. It is not a
// validated measure of relationship strength, and nothing anyone answered is ever scored.
(function (root) {
  var config = {
    // Points per verified action. Each count comes from the database function
    // pipeline_challenge_leaderboard(); `field` is the name of that count.
    // enabled:false keeps an action out of the score and out of the explanation.
    // To add community-attributed waitlist signups later: set the weight and enabled:true here
    // (the database already returns `waitlist_signups`, currently always 0).
    weights: {
      completed_response: { field: 'completed_responses', points: 10, enabled: true, label: 'Completing the experiment' },
      invitation_opened: { field: 'invitations_opened', points: 2, enabled: true, label: 'An invitation someone opens' },
      referral_completed: { field: 'referrals_completed', points: 15, enabled: true, label: 'A friend you invite completes it' },
      abc_completed: { field: 'abc_completed', points: 5, enabled: true, label: 'Completing the optional ABC questions' },
      waitlist_signup: { field: 'waitlist_signups', points: 5, enabled: false, label: 'Joining the Pipeline waitlist' }
    },

    // Which Supabase project serves the leaderboard. Leave both empty to use the landing page's own
    // project (config.js). Set both to point a preview at a different (for example development)
    // project. These are the public URL and publishable key only; never a service-role key.
    supabaseUrl: '',
    supabaseKey: '',
    rpc: 'pipeline_challenge_leaderboard',

    refreshSeconds: 60,
    timeoutSeconds: 8,

    copy: {
      title: 'The Pipeline Challenge',
      sub: 'The strongest networks are built by the people who contribute to them.',
      howTitle: 'How does karma work?',
      howBody: 'Karma is earned through meaningful contributions to a community: taking part, inviting others, and helping activate the network. A network’s value comes not only from its size but from how actively its members engage.',
      howNote: 'Karma is an experimental measure of community engagement and contribution. It does not measure relationship strength, and nothing you answer is scored.',
      empty: 'The Challenge is getting ready. Communities will appear here as members start contributing.',
      error: 'The leaderboard is unavailable right now.'
    }
  };
  root.PIPELINE_CHALLENGE_CONFIG = config;
  if (typeof module !== 'undefined' && module.exports) module.exports = config;
})(typeof window !== 'undefined' ? window : globalThis);
