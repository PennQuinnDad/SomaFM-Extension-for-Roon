"use strict";

const RoonApi          = require("node-roon-api");
const RoonApiTransport = require("node-roon-api-transport");
const RoonApiStatus    = require("node-roon-api-status");
const RoonApiBrowse    = require("node-roon-api-browse");
const express          = require("express");
const path             = require("path");
const somafm           = require("./lib/somafm");

const PORT = process.env.PORT || 3456;

let core        = null;
let transport   = null;
let browse      = null;
let zones       = {};
let lastPairedAt = 0;

const roon = new RoonApi({
    extension_id:      "com.somafm.roon-extension",
    display_name:      "SomaFM Radio",
    display_version:   "1.0.0",
    publisher:         "SomaFM Extension",
    email:             "noreply@somafm.com",
    website:           "https://somafm.com",

    core_paired: function(c) {
        core = c;
        transport = c.services.RoonApiTransport;
        browse    = c.services.RoonApiBrowse;

        transport.subscribe_zones(function(response, data) {
            if (response === "Subscribed") {
                zones = {};
                data.zones.forEach(z => { zones[z.zone_id] = z; });
            } else if (response === "Changed") {
                if (data.zones_added)   data.zones_added.forEach(z   => { zones[z.zone_id] = z; });
                if (data.zones_removed) data.zones_removed.forEach(id => { delete zones[id]; });
                if (data.zones_changed) data.zones_changed.forEach(z  => { zones[z.zone_id] = z; });
            }
        });

        lastPairedAt = Date.now();
        svc_status.set_status("Connected to Roon", false);
        console.log("Roon core paired:", c.display_name);
    },

    core_unpaired: function(c) {
        core = null;
        transport = null;
        browse = null;
        // Keep zones cached — /api/zones uses lastPairedAt to serve them for 30s
        svc_status.set_status("Reconnecting...", false);
        console.log("Roon core unpaired, will reconnect...");
    }
});

const svc_status = new RoonApiStatus(roon);

roon.init_services({
    required_services: [ RoonApiTransport, RoonApiBrowse ],
    provided_services: [ svc_status ]
});

// --- Express server ---

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/channels", async (req, res) => {
    try {
        const channels = await somafm.getChannels();
        res.json(channels);
    } catch (err) {
        console.error("Error fetching channels:", err.message);
        res.status(500).json({ error: "Failed to fetch channels" });
    }
});

app.get("/api/channels/:id/playlist", async (req, res) => {
    try {
        const songs = await somafm.getPlaylist(req.params.id);
        res.json(songs);
    } catch (err) {
        console.error("Error fetching playlist:", err.message);
        res.status(500).json({ error: "Failed to fetch playlist" });
    }
});

app.get("/api/zones", (req, res) => {
    const zoneList = Object.values(zones).map(z => ({
        zone_id:      z.zone_id,
        display_name: z.display_name,
        state:        z.state,
        now_playing:  z.now_playing || null
    }));

    if (core) {
        return res.json({ connected: true, zones: zoneList });
    }

    // Not currently connected — show cached zones if we were recently paired
    const recentlyPaired = (Date.now() - lastPairedAt) < 30000;
    if (recentlyPaired && zoneList.length > 0) {
        return res.json({ connected: true, reconnecting: true, zones: zoneList });
    }

    res.json({ connected: false, zones: [] });
});

app.post("/api/play", async (req, res) => {
    const { channelId, zoneId } = req.body;

    if (!core || !browse || !transport) {
        return res.status(503).json({ error: "Not connected to Roon" });
    }
    if (!channelId || !zoneId) {
        return res.status(400).json({ error: "channelId and zoneId are required" });
    }

    try {
        const channel = await somafm.getChannel(channelId);
        if (!channel) {
            return res.status(404).json({ error: "Channel not found" });
        }

        // Try to play from My Live Radio
        playFromMyLiveRadio(channel, zoneId, async (err) => {
            try {
                if (!err) return res.json({ status: "playing", channel: channel.title });

                // Not in My Live Radio — resolve the stream URL for the user to add
                const streamUrl = await somafm.resolveStreamUrl(channel.streamUrl);
                res.status(404).json({
                    error: "not_in_library",
                    channel: channel.title,
                    streamUrl: streamUrl
                });
            } catch (innerErr) {
                console.error("Play callback error:", innerErr.message);
                res.status(500).json({ error: "Failed to play channel" });
            }
        });
    } catch (err) {
        console.error("Play error:", err.message);
        res.status(500).json({ error: "Failed to play channel" });
    }
});

// Try to find and play the station from the user's My Live Radio list
function playFromMyLiveRadio(channel, zoneId, done) {
    browse.browse({ hierarchy: "internet_radio", pop_all: true }, (err, result) => {
        if (err) return done(err);

        browse.load({ hierarchy: "internet_radio", count: 500 }, (err, loadResult) => {
            if (err) return done(err);

            // The root of internet_radio IS My Live Radio — stations are here directly
            const station = loadResult.items.find(item => {
                if (!item.title) return false;
                const t = item.title.toLowerCase();
                const chTitle = channel.title.toLowerCase();
                const chId = channel.id.toLowerCase();
                return t.includes(chTitle) ||
                       (t.includes("somafm") && t.includes(chId)) ||
                       t.includes("somafm: " + chTitle) ||
                       t.includes("somafm:" + chTitle);
            });

            if (!station) return done("not_found");

            console.log(`Found "${station.title}" in My Live Radio, playing...`);
            browse.browse({
                hierarchy: "internet_radio",
                item_key: station.item_key,
                zone_or_output_id: zoneId
            }, (err) => {
                done(err || null);
            });
        });
    });
}

// Get direct stream URLs for all channels (for adding to Roon's My Live Radio)
app.get("/api/stream-urls", async (req, res) => {
    try {
        const channels = await somafm.getChannels();
        const urls = await Promise.all(channels.map(async (ch) => {
            const directUrl = await somafm.resolveStreamUrl(ch.streamUrl);
            return {
                id:    ch.id,
                title: ch.title,
                url:   directUrl
            };
        }));
        res.json(urls);
    } catch (err) {
        console.error("Error resolving stream URLs:", err.message);
        res.status(500).json({ error: "Failed to resolve stream URLs" });
    }
});

// Start servers
app.listen(PORT, () => {
    console.log(`SomaFM Extension web UI: http://localhost:${PORT}`);
});

roon.start_discovery();
console.log("SomaFM Extension started. Waiting for Roon core...");
