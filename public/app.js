"use strict";

const channelListEl  = document.getElementById("channel-list");
const playlistPanel  = document.getElementById("playlist-panel");
const playlistBack   = document.getElementById("playlist-back");
const playlistPlay   = document.getElementById("playlist-play");
const playlistImg    = document.getElementById("playlist-img");
const playlistTitle  = document.getElementById("playlist-title");
const playlistGenre  = document.getElementById("playlist-genre");
const playlistDesc   = document.getElementById("playlist-desc");
const playlistNow    = document.getElementById("playlist-now");
const playlistListeners = document.getElementById("playlist-listeners");
const playlistDj     = document.getElementById("playlist-dj");
const playlistTracks = document.getElementById("playlist-tracks");
const zoneSelect     = document.getElementById("zone-select");
const roonStatus     = document.getElementById("roon-status");

let channels = [];
let currentChannel = null;

// --- Helpers ---

function esc(str) {
    const d = document.createElement("div");
    d.textContent = str;
    return d.innerHTML;
}

async function fetchJSON(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

async function postJSON(url, body) {
    const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
    });
    return res.json();
}

// --- Toast notifications ---

function showToast(message, type) {
    const existing = document.querySelector(".toast");
    if (existing) existing.remove();

    const toast = document.createElement("div");
    toast.className = `toast ${type || ""}`;
    toast.textContent = message;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
}

// --- Channels ---

async function loadChannels() {
    try {
        channels = await fetchJSON("/api/channels");
        renderChannels();
    } catch (err) {
        channelListEl.innerHTML = '<div class="loading">Failed to load channels. Retrying...</div>';
        setTimeout(loadChannels, 5000);
    }
}

function renderChannels() {
    channelListEl.innerHTML = "";

    channels.forEach(ch => {
        const card = document.createElement("div");
        card.className = "channel-card";
        card.innerHTML = `
            <img src="${esc(ch.image)}" alt="${esc(ch.title)}" loading="lazy">
            <div class="channel-info">
                <h3>${esc(ch.title)}</h3>
                <div class="genre">${esc(ch.genre)}</div>
                <div class="description">${esc(ch.description)}</div>
                <div class="channel-meta">
                    <span class="listeners">${ch.listeners.toLocaleString()} listeners</span>
                    <span class="now-playing">${esc(ch.lastPlaying)}</span>
                </div>
            </div>
        `;
        card.addEventListener("click", () => openPlaylist(ch));
        channelListEl.appendChild(card);
    });
}

// --- Playlist ---

async function openPlaylist(channel) {
    currentChannel = channel;

    playlistImg.src = channel.largeimage || channel.image;
    playlistTitle.textContent = channel.title;
    playlistGenre.textContent = channel.genre;
    playlistDesc.textContent = channel.description;
    playlistNow.textContent = channel.lastPlaying || "...";
    playlistListeners.textContent = `${channel.listeners.toLocaleString()} listeners`;
    playlistDj.textContent = channel.dj ? `DJ: ${channel.dj}` : "";

    channelListEl.classList.add("hidden");
    playlistPanel.classList.remove("hidden");

    playlistTracks.innerHTML = '<div class="loading">Loading playlist...</div>';

    try {
        const songs = await fetchJSON(`/api/channels/${channel.id}/playlist`);
        renderTracks(songs);
    } catch (err) {
        playlistTracks.innerHTML = '<div class="loading">Failed to load playlist</div>';
    }
}

function renderTracks(songs) {
    playlistTracks.innerHTML = "";

    if (!songs.length) {
        playlistTracks.innerHTML = '<div class="loading">No recent tracks</div>';
        return;
    }

    songs.forEach(song => {
        const item = document.createElement("div");
        item.className = "track-item";

        const date = new Date(song.date * 1000);
        const timeStr = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

        item.innerHTML = `
            <span class="track-time">${timeStr}</span>
            <span class="track-artist">${esc(song.artist)}</span>
            <span class="track-title">${esc(song.title)}</span>
            <span class="track-album">${esc(song.album || "")}</span>
        `;
        playlistTracks.appendChild(item);
    });
}

function closePlaylist() {
    currentChannel = null;
    playlistPanel.classList.add("hidden");
    channelListEl.classList.remove("hidden");
}

// --- Zones ---

async function loadZones() {
    try {
        const data = await fetchJSON("/api/zones");
        const selected = zoneSelect.value || localStorage.getItem("somafm_zone");

        zoneSelect.innerHTML = "";

        if (!data.connected) {
            zoneSelect.innerHTML = '<option value="">Not connected to Roon</option>';
            roonStatus.className = "status-dot disconnected";
            roonStatus.title = "Disconnected";
            return;
        }

        roonStatus.className = "status-dot connected";
        roonStatus.title = "Connected to Roon";

        if (!data.zones.length) {
            zoneSelect.innerHTML = '<option value="">No zones available</option>';
            return;
        }

        data.zones.forEach(z => {
            const opt = document.createElement("option");
            opt.value = z.zone_id;
            opt.textContent = z.display_name;
            if (z.zone_id === selected) opt.selected = true;
            zoneSelect.appendChild(opt);
        });
    } catch {
        // Server not ready yet
    }
}

zoneSelect.addEventListener("change", () => {
    localStorage.setItem("somafm_zone", zoneSelect.value);
});

// --- Play ---

async function playChannel() {
    if (!currentChannel) return;

    const zoneId = zoneSelect.value;
    if (!zoneId) {
        showToast("Select a Roon zone first", "error");
        return;
    }

    playlistPlay.disabled = true;
    playlistPlay.textContent = "Starting...";

    try {
        const result = await postJSON("/api/play", {
            channelId: currentChannel.id,
            zoneId: zoneId
        });

        if (result.error === "not_in_library") {
            showAddStationDialog(currentChannel, result.streamUrl);
        } else if (result.error) {
            showToast(result.error, "error");
        } else {
            showToast(`Playing ${currentChannel.title}`, "success");
        }
    } catch (err) {
        showToast("Failed to start playback", "error");
    } finally {
        playlistPlay.disabled = false;
        playlistPlay.textContent = "Play";
    }
}

// --- Events ---

playlistBack.addEventListener("click", closePlaylist);
playlistPlay.addEventListener("click", playChannel);

// --- Add Station Dialog ---

function showAddStationDialog(channel, streamUrl) {
    const existing = document.querySelector(".dialog-overlay");
    if (existing) existing.remove();

    const stationName = `${channel.title}: ${channel.description} [SomaFM]`;
    const imageUrl = channel.largeimage || channel.image;

    const overlay = document.createElement("div");
    overlay.className = "dialog-overlay";
    overlay.innerHTML = `
        <div class="dialog">
            <h3>Add to Roon</h3>
            <div class="dialog-station">
                <img src="${esc(imageUrl)}" alt="${esc(channel.title)}">
                <div>
                    <div class="dialog-station-name">${esc(channel.title)}</div>
                    <div class="dialog-station-genre">${esc(channel.genre)}</div>
                    <div class="dialog-station-desc">${esc(channel.description)}</div>
                </div>
            </div>
            <p>This station is not in your Roon Live Radio library yet. To add it, open Roon and go to:
            <strong>My Live Radio &rarr; + Add URL</strong></p>
            <label class="field-label">Stream URL</label>
            <div class="url-box">
                <input type="text" readonly value="${esc(streamUrl)}" id="stream-url-input">
                <button onclick="copyField('stream-url-input', 'Stream URL copied')">Copy</button>
            </div>
            <label class="field-label">Station Name</label>
            <div class="url-box">
                <input type="text" readonly value="${esc(stationName)}" id="station-name-input">
                <button onclick="copyField('station-name-input', 'Station name copied')">Copy</button>
            </div>
            <label class="field-label">Station Image URL</label>
            <div class="url-box">
                <input type="text" readonly value="${esc(imageUrl)}" id="station-image-input">
                <button onclick="copyField('station-image-input', 'Image URL copied')">Copy</button>
            </div>
            <p class="hint">After adding, come back and click Play again.</p>
            <button class="dialog-close" onclick="this.closest('.dialog-overlay').remove()">Close</button>
        </div>
    `;
    document.body.appendChild(overlay);
}

function copyField(inputId, message) {
    const input = document.getElementById(inputId);
    input.select();
    navigator.clipboard.writeText(input.value);
    showToast(message, "success");
}

// --- Init ---

loadChannels();
loadZones();

// Refresh zones every 5s, channels every 60s
setInterval(loadZones, 5000);
setInterval(loadChannels, 60000);
