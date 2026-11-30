// eslint-disable-next-line @typescript-eslint/no-require-imports
require('module-alias').addAlias('@tweetr', require('path').join(__dirname, '.'));

import BlueskyApiClient from '@tweetr/bluesky/BlueskyApiClient';

const client = new BlueskyApiClient({
  bluesky: {
    identifier: '',
    password: '',
  },
  obs: { gameLayout: '' },
  useEsaLayouts: false,
});

// client.uploadMedia('/home/duncte123/Downloads/riek face.jpg')
//   .then((media) => {
//     client.post('AAAAAAAA', media, { dryRun: true }).then((data) => console.log(data));
//   });

client.parseFacets(
  'Hello @world.bsky.app, I like @im.going-g.host!! cheese :) '
  + 'prefix https://example.com/index.html http://bsky.app suffix This is a #test tweet #bluesky',
)
  .then((facets) => {
    console.log(JSON.stringify(facets, null, 2));
  });
