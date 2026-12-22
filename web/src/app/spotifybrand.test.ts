import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spotifyItemURL, spotifyMeta, spotifyOpen, spotifyLogo } from './spotifybrand.ts';

test('the link back goes to the item on Spotify, nothing else', () => {
  assert.equal(spotifyItemURL('https://open.spotify.com/track/1111111111AAAAAAAAAAAA?si=x'), 'https://open.spotify.com/track/1111111111AAAAAAAAAAAA');
  assert.equal(spotifyItemURL('https://open.spotify.com/intl-nl/track/1111111111AAAAAAAAAAAA'), 'https://open.spotify.com/track/1111111111AAAAAAAAAAAA');
  assert.equal(spotifyItemURL('https://open.spotify.com/playlist/pl1234567890123AKfake'), 'https://open.spotify.com/playlist/pl1234567890123AKfake');
  assert.equal(spotifyItemURL('https://evil.example/track/1111111111AAAAAAAAAAAA'), '');
  assert.equal(spotifyItemURL('javascript:alert(1)'), '');
  assert.equal(spotifyOpen('https://www.youtube.com/watch?v=x'), '');
});

test('the link carries the logo, the words and a new tab', () => {
  const a = spotifyOpen('https://open.spotify.com/track/1111111111AAAAAAAAAAAA', 'icon');
  assert.match(a, /^<a class="spopen small" data-sp-open href="https:\/\/open\.spotify\.com\/track\/1111111111AAAAAAAAAAAA" target="_blank" rel="noopener noreferrer">/);
  assert.ok(a.includes('data-sp-logo="icon"') && a.includes('role="img"') && a.includes('aria-label="Spotify"'));
  assert.ok(spotifyLogo().includes('data-sp-logo="logo"'));
});

test('title and artists as Spotify names them', () => {
  assert.equal(spotifyMeta('Stand-in', ['De Testers', 'Gast']), 'Stand-in · De Testers, Gast');
  assert.equal(spotifyMeta('', []), '');
  assert.equal(spotifyMeta(undefined, ['A']), 'A');
});
