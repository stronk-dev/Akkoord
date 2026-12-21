// An original cover fixture. Keep all lookup traffic inside this document.
// Exercise the same search UI and recording choice as a real band member.
export async function coverLookup(page) {
  await page.ev(`const original=window.fetch;
    window.coverCalls=[];
    const song={artist:'Dwaallicht',title:'Zon op de kade',duration:20,album:'Veerpont'};
    const row={id:501,trackName:song.title,artistName:song.artist,albumName:song.album,duration:song.duration,hasSyncedLyrics:true};
    window.fetch=async (input,opts)=>{
      const url=new URL(typeof input==='string'?input:input.url,location.origin);
      const path=url.pathname.replace(/^\\/api\\/b\\/[^/]+\\//,'/api/');
      if(url.hostname==='lrclib.net'){
        coverCalls.push({path,params:Object.fromEntries(url.searchParams)});
        if(path==='/api/get/501')return Response.json({...row,syncedLyrics:'[00:02.00]Zon op de kade\\n[00:07.00]De veerpont zwaait terug\\n[00:12.00]Nog een rondje varen'});
        return Response.json([row]);
      }
      if(['/api/song-lookup','/api/chord-search','/api/catalogue/search'].includes(path)&&opts?.method==='POST'){
        const data=JSON.parse(opts.body);
        coverCalls.push({path,data});
        if(path==='/api/song-lookup'){
          if(data.ids)return Response.json({results:[
            {...song,source:'YouTube',youtube:'https://www.youtube.com/watch?v=abcdefghijk',match:'zeker',via:'musicbrainz'},
            {...song,source:'Spotify',spotify:'https://open.spotify.com/track/0123456789012345678901',match:'waarschijnlijk',via:'title'}
          ]});
          return Response.json({results:[{...song,source:'MusicBrainz',mbid:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',isrc:'NLAAA2600999'}]});
        }
        if(path==='/api/chord-search')return Response.json({available:false,charts:[]});
        return Response.json({results:[],charts:[{...song,id:'kade',source:'Chordonomicon',license:'CC BY-NC 4.0',via:'musicbrainz',match:'zeker',chords:['Am','D','G','Em','C','F']}]});
      }
      return original(input,opts)
    };`);
}
