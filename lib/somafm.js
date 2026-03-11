"use strict";

const CHANNELS_URL = "https://somafm.com/channels.json";
const SONGS_URL = "https://somafm.com/songs";
const CHANNELS_CACHE_MS = 5 * 60 * 1000;
const PLAYLIST_CACHE_MS = 2 * 60 * 1000;

let channelsCache = null;
let channelsCacheTime = 0;
const playlistCache = new Map();

async function fetchJSON(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
    return res.json();
}

async function getChannels() {
    const now = Date.now();
    if (channelsCache && (now - channelsCacheTime) < CHANNELS_CACHE_MS) {
        return channelsCache;
    }

    const data = await fetchJSON(CHANNELS_URL);
    const channels = data.channels.map(ch => {
        const mp3Stream = ch.playlists.find(p => p.format === "mp3" && p.quality === "highest");
        const aacStream = ch.playlists.find(p => p.format === "aac" && p.quality === "highest");
        const streamUrl = mp3Stream ? mp3Stream.url : (aacStream ? aacStream.url : ch.playlists[0]?.url);

        return {
            id:          ch.id,
            title:       ch.title,
            description: ch.description,
            dj:          ch.dj,
            genre:       ch.genre ? ch.genre.replace(/\|/g, ", ") : "",
            image:       ch.image,
            largeimage:  ch.largeimage,
            xlimage:     ch.xlimage,
            listeners:   parseInt(ch.listeners, 10) || 0,
            lastPlaying: ch.lastPlaying || "",
            streamUrl:   streamUrl,
            playlists:   ch.playlists
        };
    });

    channels.sort((a, b) => b.listeners - a.listeners);
    channelsCache = channels;
    channelsCacheTime = now;
    return channels;
}

async function getPlaylist(channelId) {
    const now = Date.now();
    const cached = playlistCache.get(channelId);
    if (cached && (now - cached.time) < PLAYLIST_CACHE_MS) {
        return cached.data;
    }

    const data = await fetchJSON(`${SONGS_URL}/${channelId}.json`);
    const songs = (data.songs || []).map(s => ({
        title:  s.title,
        artist: s.artist,
        album:  s.album,
        date:   parseInt(s.date, 10) || 0
    }));

    playlistCache.set(channelId, { data: songs, time: now });
    return songs;
}

async function getChannel(channelId) {
    const channels = await getChannels();
    return channels.find(ch => ch.id === channelId) || null;
}

async function resolveStreamUrl(plsUrl) {
    try {
        const res = await fetch(plsUrl);
        const text = await res.text();
        const match = text.match(/^File1=(.*)/m);
        return match ? match[1].trim() : plsUrl;
    } catch {
        return plsUrl;
    }
}

module.exports = { getChannels, getPlaylist, getChannel, resolveStreamUrl };
