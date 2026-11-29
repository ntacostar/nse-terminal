"""Pre-record Jarvis's fixed lines with a natural neural voice (Microsoft 'Ryan', British English) so the
greeting plays instantly and sounds human. Runs in GitHub Actions; files are committed once and reused."""
import asyncio, os, sys
import edge_tts

VOICE, RATE = "en-GB-RyanNeural", "+6%"
LINES = {
    "greet1": "Hey boss, what can I help you with today?",
    "greet2": "Hey boss. What are we looking at today?",
    "greet3": "Morning, boss. What can I pull up for you?",
    "greet4": "Evening, boss. What do you need?",
    "onit": "On it, boss.",
    "again": "Sorry boss, I didn't catch that. Say it again?",
}
OUT = os.path.join(os.path.dirname(__file__), "..", "site", "voice")


async def main():
    os.makedirs(OUT, exist_ok=True)
    for k, text in LINES.items():
        path = os.path.join(OUT, k + ".mp3")
        if os.path.exists(path) and os.path.getsize(path) > 2000 and "--force" not in sys.argv:
            continue
        await edge_tts.Communicate(text, VOICE, rate=RATE).save(path)
        print("recorded", k, os.path.getsize(path), "bytes")

asyncio.run(main())
