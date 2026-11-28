const CentralEmbedHandler = require('./centralEmbed');

class PlayerHandler {
    constructor(client) {
        this.client = client;
        this.centralEmbed = new CentralEmbedHandler(client);
    }

    async createPlayer(guildId, voiceChannelId, textChannelId, options = {}) {
        try {
            let player = this.client.riffy.players.get(guildId);
            
            if (player) {
                if (player.voiceChannel === voiceChannelId) {
                    return player;
                } else {
                    await player.setVoiceChannel(voiceChannelId);
                    return player;
                }
            }

            player = this.client.riffy.createConnection({
                guildId: guildId,
                voiceChannel: voiceChannelId,
                textChannel: textChannelId,
                deaf: true,
                ...options
            });

            return player;
        } catch (error) {
            console.error('Player creation error:', error.message);
            return null;
        }
    }

    async playSong(player, query, requester) {
        try {
            if (!player) {
                return { type: 'error', message: 'Player not available' };
            }

            const requestedQuery = String(query || '').trim();
            if (!requestedQuery) {
                return { type: 'error', message: 'A song name or URL is required' };
            }

            // Keep direct URLs unchanged. For text searches, try Lavalink's
            // configured search source first, then explicitly fall back to YouTube.
            const isUrl = /^https?:\/\//i.test(requestedQuery);
            const queriesToTry = isUrl
                ? [requestedQuery]
                : [requestedQuery, `ytsearch:${requestedQuery}`];

            let resolveResult = null;
            let lastLoadType = null;

            for (const searchQuery of queriesToTry) {
                try {
                    const result = await this.client.riffy.resolve({
                        query: searchQuery,
                        requester: requester
                    });

                    lastLoadType = result?.loadType || 'unknown';

                    if (
                        result &&
                        ['track', 'search', 'playlist'].includes(result.loadType) &&
                        Array.isArray(result.tracks) &&
                        result.tracks.length > 0
                    ) {
                        resolveResult = result;
                        break;
                    }

                    console.warn(
                        `⚠️ Music search returned "${lastLoadType}" for query: ${searchQuery}`
                    );
                } catch (resolveError) {
                    console.error(
                        `⚠️ Music search failed for "${searchQuery}":`,
                        resolveError.message
                    );
                }
            }

            if (!resolveResult) {
                return {
                    type: 'error',
                    message: `No tracks returned by Lavalink (last load type: ${lastLoadType || 'unknown'})`
                };
            }

            const { loadType, tracks, playlistInfo } = resolveResult;

            if (loadType === 'playlist') {
                const validTracks = tracks.filter(track => track && track.info);

                for (const track of validTracks) {
                    track.info.requester = requester;
                    player.queue.add(track);
                }

                if (validTracks.length > 0 && !player.playing && !player.paused) {
                    await player.play();
                }

                return {
                    type: 'playlist',
                    tracks: validTracks.length,
                    name: playlistInfo?.name || 'Unknown Playlist'
                };
            }

            const track = tracks.find(item => item && item.info);
            if (!track) {
                return { type: 'error', message: 'No playable track returned by Lavalink' };
            }

            track.info.requester = requester;
            player.queue.add(track);

            if (!player.playing && !player.paused) {
                await player.play();
            }

            return {
                type: 'track',
                track: track
            };
        } catch (error) {
            console.error('Play song error:', error);
            return { type: 'error', message: error.message || 'Failed to play song' };
        }
    }


    async getThumbnailSafely(track) {
        try {
        
            if (track.info.thumbnail instanceof Promise) {
                const thumbnail = await Promise.race([
                    track.info.thumbnail,
                    new Promise((_, reject) => setTimeout(() => reject('timeout'), 2000))
                ]);
                return typeof thumbnail === 'string' ? thumbnail : null;
            }
            
      
            if (typeof track.info.thumbnail === 'string' && track.info.thumbnail.trim() !== '') {
                return track.info.thumbnail;
            }
            
      
            if (track.info.identifier && track.info.sourceName === 'youtube') {
                return `https://img.youtube.com/vi/${track.info.identifier}/maxresdefault.jpg`;
            }
            
            return null;
        } catch (error) {
          
            if (track.info.identifier && track.info.sourceName === 'youtube') {
                return `https://img.youtube.com/vi/${track.info.identifier}/maxresdefault.jpg`;
            }
            return null;
        }
    }

    async getPlayerInfo(guildId) {
        try {
            const player = this.client.riffy.players.get(guildId);
            
            if (!player || !player.current || !player.current.info) {
                return null;
            }

      
            const thumbnail = await this.getThumbnailSafely(player.current);
            
            if (!thumbnail) {
                console.warn("⚠️ Thumbnail not available, using fallback.");
            }
            
            return {
                title: player.current.info.title || 'Unknown Title',
                author: player.current.info.author || 'Unknown Artist',
                duration: player.current.info.length || 0,
                thumbnail: thumbnail,
                requester: player.current.info.requester || null,
                playing: player.playing || false,
                paused: player.paused || false,
                position: player.position || 0,
                volume: player.volume || 50,
                loop: player.loop || 'none',
                queueLength: player.queue.size || 0
            };
        } catch (error) {
            console.error('Get player info error:', error.message);
            return null;
        }
    }

    initializeEvents() {
        this.client.riffy.on('trackStart', async (player, track) => {
            try {
                const trackTitle = track?.info?.title || 'Unknown Track';
                console.log(`🎵 Started playing: ${trackTitle} in ${player.guildId}`);
                
                if (this.client.statusManager) {
                    await this.client.statusManager.onTrackStart(player.guildId);
                }
                
                if (track && track.info) {
                    const thumbnail = await this.getThumbnailSafely(track);
                    
                    await this.centralEmbed.updateCentralEmbed(player.guildId, {
                        title: track.info.title || 'Unknown Title',
                        author: track.info.author || 'Unknown Artist',
                        duration: track.info.length || 0,
                        thumbnail: thumbnail,
                        requester: track.info.requester || null,
                        paused: player.paused || false,
                        volume: player.volume || 50,
                        loop: player.loop || 'none',
                        queueLength: player.queue.size || 0
                    });
                }
            } catch (error) {
                console.error('Track start error:', error.message);
            }
        });

        this.client.riffy.on('trackEnd', async (player, track) => {
            try {
                const trackTitle = track?.info?.title || 'Unknown Track';
                console.log(`🎵 Finished playing: ${trackTitle} in ${player.guildId}`);
                
                if (this.client.statusManager) {
                    await this.client.statusManager.onTrackEnd(player.guildId);
                }
            } catch (error) {
                console.error('Track end error (handled):', error.message);
            }
        });

        this.client.riffy.on('queueEnd', async (player) => {
            try {
                console.log(`🎵 Queue ended in ${player.guildId}`);
        
                await this.centralEmbed.updateCentralEmbed(player.guildId, null);
        
                const serverConfig = await require('../models/Server').findById(player.guildId);
        
                player.isAutoplay = !!serverConfig?.settings?.autoplay;
                const autoLeave = serverConfig?.settings?.autoLeave ?? true;

                console.log(
                    `🎵 Queue End | Autoplay: ${player.isAutoplay ? 'ON' : 'OFF'} | AutoLeave: ${autoLeave ? 'ON' : 'OFF'}`
                );

                if (player.isAutoplay) {
                    return player.autoplay(player);
                }

                if (autoLeave) {
                    if (this.client.statusManager) {
                        await this.client.statusManager.onPlayerDisconnect(player.guildId);
                    }

                    return player.destroy();
                }

                console.log('🎵 Queue ended - staying in voice channel (AutoLeave OFF).');
                return;
            } catch (error) {
                console.error('Queue end error:', error.message);
                try {
                    player.destroy();
                } catch (destroyError) {
                    console.error('Player destroy error:', destroyError.message);
                }
            }
        });

        this.client.riffy.on('playerCreate', async (player) => {
            try {
                console.log(`🎵 Player created for guild ${player.guildId}`);
            } catch (error) {
                console.error('Player create error:', error.message);
            }
        });

        this.client.riffy.on('playerDisconnect', async (player) => {
            try {
                console.log(`🎵 Player destroyed for guild ${player.guildId}`);
                
                if (this.client.statusManager) {
                    await this.client.statusManager.onPlayerDisconnect(player.guildId);
                }
                
                await this.centralEmbed.updateCentralEmbed(player.guildId, null);
            } catch (error) {
                console.error('Player disconnect error:', error.message);
            }
        });

        this.client.riffy.on('nodeError', (node, error) => {
            console.error('🔴 Riffy Node Error:', error.message);
        });

        this.client.riffy.on('nodeDisconnect', (node) => {
            console.log('🟡 Riffy Node Disconnected:', node.name);
        });
    }
}

module.exports = PlayerHandler;