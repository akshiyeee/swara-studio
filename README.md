# Swara Studio 🎤

**A practice room that listens like a music teacher.** Sing a take and see where every note landed, or drop in a song and get its key, tempo and chords.

**[Try it live →](https://akshiyeee.github.io/swara-studio/)** Headphones help if you sing along to a track.

## Singing

- Scores for pitch, steadiness, sustain, vibrato, tone and breath, with feedback in plain language
- A pitch graph of every note. Slides and gamakas are shown but **not marked as mistakes**
- Breath map, vocal range, and a warm-up built from your weakest areas
- Progress over time, duet comparison, mock audition mode and a score card to share

## Instrumental

- Key, tempo and chord detection, with transpose and capo suggestions
- Guitar and keyboard chord shapes
- Chords synced to lyrics you paste in
- Vocal reducer for karaoke tracks, and a live tuner
- Slow down and loop any section

## How it works

Plain JavaScript and the Web Audio API, with no framework or build step.

- **Pitch:** the YIN algorithm, tracked across short overlapping windows
- **Key:** the song's note profile is compared with major and minor key profiles
- **Karaoke:** removes what sits in the centre of the stereo mix, so it needs a stereo recording

The analysis runs in your browser, and the web version saves your progress there too.

## Run it locally

```bash
git clone https://github.com/akshiyeee/swara-studio.git
cd swara-studio
python -m http.server 8000
```

Open http://localhost:8000. Browsers only allow the microphone on `localhost` or HTTPS.

---

Built by [Akshith K Ajith](https://github.com/akshiyeee), AI/ML engineer and playback singer.
