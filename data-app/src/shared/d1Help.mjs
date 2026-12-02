export const D1_HELP = {
  accountId: {
    text: 'The 32-character ID of the Cloudflare account that owns your database. Select your account in the dashboard and copy its Account ID from the account overview or dashboard URL.',
    url: 'https://dash.cloudflare.com/',
    link: 'Open Cloudflare dashboard'
  },
  databaseId: {
    text: 'The unique UUID of your D1 database, not its name. Open D1 SQL database, select your database, and copy its Database ID.',
    url: 'https://dash.cloudflare.com/?to=/:account/workers/d1',
    link: 'Find your D1 database'
  },
  password: {
    text: 'A Cloudflare API token authorizes queries. Create a custom token with D1 Read permission for the account above; use D1 Write if you also want to run manual writes. Paste the token itself, without “Bearer”.',
    url: 'https://dash.cloudflare.com/profile/api-tokens',
    link: 'Create an API token'
  }
}
