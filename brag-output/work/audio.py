"""Synthesize the soundtrack: 120 BPM, A minor, Am-F-C-G. Effects share the beat grid and reverb."""
import numpy as np
from scipy.signal import fftconvolve, butter, sosfilt
import wave

SR = 48000
DUR = 22.5
N = int(SR * DUR)
BEAT = 0.5
rng = np.random.default_rng(7)

def tt(d): return np.arange(int(SR * d)) / SR
def midi(m): return 440.0 * 2 ** ((m - 69) / 12)

music = np.zeros((2, N))   # dry bus
send = np.zeros((2, N))    # reverb send

def add(sig, at, gain=1.0, pan=0.0, rev=0.2, bus=None):
    i = int(round(at * SR))
    if i >= N: return
    sig = sig[: N - i] * gain
    l, r = np.sqrt((1 - pan) / 2), np.sqrt((1 + pan) / 2)
    music[0, i:i+len(sig)] += sig * l
    music[1, i:i+len(sig)] += sig * r
    send[0, i:i+len(sig)] += sig * l * rev
    send[1, i:i+len(sig)] += sig * r * rev

def lp(x, f, order=2):
    return sosfilt(butter(order, f, 'low', fs=SR, output='sos'), x)
def hp(x, f, order=2):
    return sosfilt(butter(order, f, 'high', fs=SR, output='sos'), x)
def bp(x, lo, hi):
    return sosfilt(butter(2, [lo, hi], 'band', fs=SR, output='sos'), x)

CHORDS = {'Am': [57, 60, 64], 'F': [53, 57, 60], 'C': [48, 52, 55], 'G': [55, 59, 62]}
ROOT = {'Am': 45, 'F': 41, 'C': 48, 'G': 43}
prog = [(0, 'Am'), (2, 'F'), (4, 'C'), (6, 'G'), (8, 'Am'), (10, 'F'), (12, 'C'), (14, 'G'), (16, 'Am'), (18, 'F'), (19, 'C')]
def chord_at(t):
    c = prog[0][1]
    for s, n in prog:
        if t >= s: c = n
    return c

# --- instruments ---
def pluck(f, d=0.6):
    x = tt(d)
    env = np.exp(-x * 7) * np.minimum(1, x / 0.004)
    s = np.sin(2*np.pi*f*x) + 0.35*np.sin(2*np.pi*2*f*x)*np.exp(-x*12) + 0.12*np.sin(2*np.pi*3*f*x)*np.exp(-x*18)
    return s * env

def pad(notes, d):
    x = tt(d)
    s = np.zeros_like(x)
    for m in notes:
        for det in (-0.08, 0.08):
            f = midi(m + 12) * (1 + det / 100 * 3)
            s += 2 * ((x * f) % 1) - 1
    s = lp(s, 1100)
    env = np.minimum(1, x / 0.25) * np.minimum(1, (d - x) / 0.3)
    return s * env / len(notes) / 2

def kick():
    x = tt(0.35)
    f = 45 + 80 * np.exp(-x * 30)
    ph = 2*np.pi*np.cumsum(f)/SR
    return np.sin(ph) * np.exp(-x * 9) * np.minimum(1, x/0.002)

def hat():
    x = tt(0.06)
    return hp(rng.standard_normal(len(x)), 7000) * np.exp(-x * 70)

def clap():
    x = tt(0.25)
    n = bp(rng.standard_normal(len(x)), 900, 3500)
    env = np.exp(-x * 22) * (1 + 0.6*np.exp(-((x-0.012)/0.003)**2))
    return n * env

def bass(f, d):
    x = tt(d)
    s = np.sin(2*np.pi*f*x) + 0.25*np.sin(2*np.pi*2*f*x)
    return s * np.minimum(1, x/0.008) * np.exp(-x*3) * np.minimum(1, (d-x)/0.02)

def bell(f, d=1.4):
    x = tt(d)
    s = np.sin(2*np.pi*f*x) + 0.4*np.sin(2*np.pi*2.76*f*x)*np.exp(-x*6) + 0.2*np.sin(2*np.pi*5.4*f*x)*np.exp(-x*10)
    return s * np.exp(-x*3.2) * np.minimum(1, x/0.003)

def tick(bright=3000):
    x = tt(0.03)
    return bp(rng.standard_normal(len(x)), bright, bright*2) * np.exp(-x*160)

def whoosh(end, length=0.5, gain=0.12):
    x = tt(length)
    n = rng.standard_normal(len(x))
    # sweep lowpass upward via segment filtering
    out = np.zeros_like(n)
    seg = 480
    zi = None
    for k in range(0, len(n), seg):
        fc = 300 + 4500 * (k/len(n))**2
        sos = butter(2, fc, 'low', fs=SR, output='sos')
        from scipy.signal import sosfilt_zi
        if zi is None: zi = sosfilt_zi(sos) * 0
        y, zi = sosfilt(sos, n[k:k+seg], zi=zi)
        out[k:k+seg] = y
    env = (x/length)**2.2
    add(out*env, end-length, gain, pan=0, rev=0.5)

# --- arrangement ---
drums_on = lambda t: (3.0 <= t < 19.0) and not (15.25 <= t < 16.0)

# pad: whole piece
for i, (s, c) in enumerate(prog):
    e = prog[i+1][0] if i+1 < len(prog) else DUR
    add(pad(CHORDS[c], e - s + 0.3 if c != 'C' or s != 19 else DUR - s), s, 0.16, rev=0.5)

# pluck arpeggio 8ths, from 0 to 19
pat = [0, 1, 2, 1, 2, 0, 2, 1]
for k in range(int(19/0.25)):
    t = k * 0.25
    c = CHORDS[chord_at(t)]
    m = c[pat[k % 8] % 3] + 12 + (12 if k % 8 == 4 else 0)
    g = 0.11 if t < 3 else 0.085
    if 15.25 <= t < 16.0: continue
    add(pluck(midi(m)), t, g, pan=(-0.3 if k % 2 else 0.3), rev=0.35)

# drums + bass
for k in range(int(DUR/0.125)):
    t = k * 0.125
    if not drums_on(t): continue
    beat_pos = (t / BEAT)
    on_beat = abs(beat_pos - round(beat_pos)) < 1e-9
    bnum = int(round(beat_pos)) % 4
    four = 11.0 <= t < 14.5
    if on_beat and (bnum in (0, 2) or four):
        add(kick(), t, 0.55, rev=0.05)
    if on_beat and bnum in (1, 3) and t >= 6.0:
        add(clap(), t, 0.16, pan=0.05, rev=0.4)
    eighth = abs((t/0.25) - round(t/0.25)) < 1e-9
    if eighth and not on_beat:
        add(hat(), t, 0.05 if not four else 0.07, pan=0.35, rev=0.1)
    if eighth:
        c = chord_at(t)
        oct_ = 12 if (k//2) % 4 == 3 else 0
        add(bass(midi(ROOT[c] - 12 + oct_ + 12), 0.23), t, 0.22, rev=0.02)

# outro hit + ring
add(kick(), 19.0, 0.6, rev=0.1)
for m in [48, 55, 60, 64, 67]:
    add(pluck(midi(m+12), 2.5), 19.0, 0.08, rev=0.6)
add(bass(midi(36), 2.5), 19.0, 0.3)
add(bell(midi(84), 3.0), 19.0, 0.05, rev=0.7)

# --- sound effects on the grid ---
for end, g in [(3.0, 0.10), (6.0, 0.05), (11.0, 0.10), (14.5, 0.08), (19.0, 0.10)]:
    whoosh(end, 0.5, g)
# typing ticks (16ths)
for a, b in [(6.5, 7.625), (14.625, 15.125)]:
    t = a
    while t < b:
        add(tick(2500 + rng.uniform(-400, 400)), t, 0.05 * rng.uniform(0.6, 1.0), pan=rng.uniform(-.2, .2), rev=0.15)
        t += 0.125
# clicks
for t in (8.0, 15.25):
    add(tick(1800), t, 0.14, rev=0.2)
    add(kick()[:2000] * 0.3, t, 0.25, rev=0.1)
# answer chime (A, E in key) and source ticks
add(bell(midi(81)), 8.5, 0.06, pan=-0.1, rev=0.6)
add(bell(midi(88)), 8.5, 0.035, pan=0.1, rev=0.6)
for i, t in enumerate((8.75, 8.875, 9.0)):
    add(pluck(midi([76, 79, 81][i]), 0.4), t, 0.05, rev=0.4)
add(pluck(midi(84), 0.5), 9.25, 0.05, rev=0.5)
# rerank riser + landing
x = tt(0.625)
riser = bp(rng.standard_normal(len(x)), 1500, 6000) * (x/0.625)**2
add(riser, 12.25, 0.05, rev=0.5)
add(bell(midi(76)), 13.0, 0.05, rev=0.6)
add(bell(midi(72)), 13.0, 0.03, rev=0.6)
# "nope": E5 -> C5
add(bell(midi(76), 0.8), 15.75, 0.07, rev=0.5)
add(bell(midi(72), 1.2), 16.0, 0.07, rev=0.5)
add(pluck(midi(69), 0.5), 16.25, 0.04, rev=0.5)

# --- mix ---
ir_len = int(SR * 1.4)
xi = np.arange(ir_len) / SR
ir = np.stack([rng.standard_normal(ir_len), rng.standard_normal(ir_len)]) * np.exp(-xi * 4.0)
ir = np.stack([lp(ir[0], 5000), lp(ir[1], 5000)]) * 0.03
wet = np.stack([fftconvolve(send[c], ir[c])[:N] for c in range(2)])
mix = music + wet
mix = np.stack([hp(mix[c], 30) for c in range(2)])
mix /= np.max(np.abs(mix)) + 1e-9
mix = np.tanh(mix * 1.3) / np.tanh(1.3) * 0.89
fade = np.ones(N); fl = int(SR*0.5); fade[-fl:] = np.linspace(1, 0, fl)**1.5
fi = int(SR*0.01); fade[:fi] = np.linspace(0, 1, fi)
mix *= fade
pcm = (mix.T * 32767).astype(np.int16)
with wave.open('soundtrack.wav', 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print('peak', np.max(np.abs(mix)), 'rms', np.sqrt(np.mean(mix**2)))
