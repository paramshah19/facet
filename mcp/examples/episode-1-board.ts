// Builds the visuals board for "Episode 1: AI explained from zero (for vibe coders)".
// One section per scene, each exactly 1280x720 (a 16:9 video frame). Scenes follow ideas/2026-11-10-episode-1-script.md.
// Uses the same board operations the Claude connection uses, so it can be run against any FacetDoc.
import type { BoardShapeType, FacetDoc } from '@facet/shared';
import { addConnectors, addSections, addShapes, addStickies, updateNode, type Side } from '../src/board';

const W = 1280;
const H = 720;
const COLS = 2;
const GAP_X = 80;
const GAP_Y = 100;

export function buildEpisode1Board(doc: FacetDoc): { sections: number; items: number } {
  let items = 0;

  const frames: Array<{ title: string; draw: (f: Frame) => void }> = [];

  class Frame {
    constructor(readonly id: string) {}
    private font(id: string, size: number) {
      const n = doc.getNode(id)!;
      doc.updateNode(id, { textStyle: { ...n.textStyle!, fontSize: size } });
    }
    sticky(text: string, color: string, x: number, y: number, w = 240, h = 240, fs = 22): string {
      const [id] = addStickies(doc, undefined, [{ text, color, x, y, section: this.id }], '');
      updateNode(doc, id, { width: w, height: h });
      this.font(id, fs);
      items++;
      return id;
    }
    shape(text: string, shapeType: BoardShapeType, color: string | undefined, x: number, y: number, w: number, h: number, fs = 22): string {
      const [id] = addShapes(doc, undefined, [{ text, shapeType, color, x, y, width: w, height: h, section: this.id }]);
      this.font(id, fs);
      items++;
      return id;
    }
    arrow(from: string, to: string, opts: { label?: string; lineType?: 'straight' | 'elbow' | 'curved'; fromSide?: Side; toSide?: Side } = {}): void {
      addConnectors(doc, undefined, [{ from, to, label: opts.label, lineType: opts.lineType ?? 'straight', fromSide: opts.fromSide, toSide: opts.toSide }]);
    }
  }

  const scene = (title: string, draw: (f: Frame) => void) => frames.push({ title, draw });

  // 0 ---------------------------------------------------------------- title card
  scene('0  Title card', (f) => {
    f.shape('AI explained from zero', 'rounded', 'violet', 190, 170, 900, 220, 60);
    f.shape('for vibe coders', 'rounded', 'yellow', 440, 440, 400, 110, 36);
  });

  // 1 ---------------------------------------------------------------- hook
  scene('1  Hook: why your AI keeps failing you', (f) => {
    f.sticky('It says “done”. You run it. Still broken.', 'red', 70, 60, 360, 260, 26);
    f.sticky('20 messages in, it forgets what it built at the start.', 'orange', 460, 60, 360, 260, 26);
    f.sticky('It uses a function that does not exist.', 'pink', 850, 60, 360, 260, 26);
    f.shape('It is not broken. It is doing exactly what it was built to do.', 'rounded', 'yellow', 140, 390, 1000, 170, 38);
    f.sticky('Let’s find out what that is.', 'blue', 400, 595, 480, 90, 26);
  });

  // 2 ---------------------------------------------------------------- family tree
  scene('2  What is AI? The family tree', (f) => {
    f.shape('', 'ellipse', 'blue', 30, 50, 700, 600);
    f.shape('', 'ellipse', 'violet', 110, 130, 540, 440);
    f.shape('', 'ellipse', 'pink', 190, 210, 380, 280);
    f.shape('LLM', 'ellipse', 'yellow', 260, 290, 240, 120, 34);
    f.shape('AI', 'rounded', 'white', 330, 62, 100, 44, 24);
    f.shape('Machine learning', 'rounded', 'white', 270, 140, 220, 44, 22);
    f.shape('Neural networks', 'rounded', 'white', 285, 220, 190, 44, 20);
    f.sticky('AI: software that does things that normally need human smarts.', 'blue', 780, 40, 440, 135, 22);
    f.sticky('Machine learning: software that learns from examples instead of rules.', 'violet', 780, 195, 440, 135, 22);
    f.sticky('Neural network: layers of numbers that get adjusted during training.', 'pink', 780, 350, 440, 135, 22);
    f.sticky('LLM (Large Language Model): a neural network built for language. ChatGPT, Claude and Gemini are LLMs.', 'yellow', 780, 505, 440, 165, 22);
  });

  // 3 ---------------------------------------------------------------- rules vs learning
  scene('3  Rules vs learning (the spam filter)', (f) => {
    f.shape('OLD WAY: a person writes rules', 'rounded', 'grey', 60, 40, 520, 70, 26);
    const rule = f.sticky('If the email says FREE, block it.', 'grey', 60, 150, 520, 110, 26);
    const broke = f.shape('Spammers write F-R-E-E. The rule breaks.', 'rounded', 'red', 60, 320, 520, 120, 26);
    f.arrow(rule, broke);
    f.shape('NEW WAY: learn from examples', 'rounded', 'green', 700, 40, 520, 70, 26);
    const spam = f.sticky('Thousands of spam emails', 'red', 700, 150, 240, 110, 22);
    const normal = f.sticky('Thousands of normal emails', 'green', 980, 150, 240, 110, 22);
    const learns = f.shape('The software finds the patterns itself.', 'rounded', 'green', 700, 320, 520, 120, 26);
    f.arrow(spam, learns);
    f.arrow(normal, learns);
    f.shape('Like how you know what a cat is: nobody gave you a rulebook. You just saw loads of cats.', 'rounded', 'yellow', 140, 520, 1000, 130, 28);
  });

  // 4 ---------------------------------------------------------------- neural network
  scene('4  Neural network: layers of numbers', (f) => {
    const layers = [
      { n: 3, x: 150, color: 'blue', label: 'Input' },
      { n: 4, x: 420, color: 'violet', label: 'Hidden layers' },
      { n: 4, x: 690, color: 'violet', label: '' },
      { n: 2, x: 960, color: 'green', label: 'Output' },
    ];
    const ids: string[][] = layers.map((L) =>
      Array.from({ length: L.n }, (_, i) => f.shape('', 'ellipse', L.color, L.x, 300 + (i - (L.n - 1) / 2) * 90 - 30, 60, 60)),
    );
    for (let l = 0; l < ids.length - 1; l++) for (const a of ids[l]) for (const b of ids[l + 1]) f.arrow(a, b);
    f.shape('Input', 'rounded', 'white', 100, 50, 160, 50, 24);
    f.shape('Hidden layers: billions of dials', 'rounded', 'white', 400, 50, 420, 50, 24);
    f.shape('Output', 'rounded', 'white', 910, 50, 160, 50, 24);
    f.shape('Training = nudging the dials a tiny bit, over and over, until the answers get better.', 'rounded', 'yellow', 140, 560, 1000, 110, 28);
  });

  // 5 ---------------------------------------------------------------- LLM next token
  scene('5  LLM = next-word predictor', (f) => {
    const words = ["I’m", 'going', 'to', 'the'].map((t, i) => f.shape(t, 'square', 'blue', 60 + i * 160, 100, 140, 80, 28));
    const q = f.shape('?', 'ellipse', 'violet', 710, 90, 100, 100, 44);
    f.arrow(words[3], q);
    const picks = ['shop', 'park', 'gym'].map((t, i) => f.sticky(t, 'green', 920, 30 + i * 110, 300, 90, 30));
    for (const p of picks) f.arrow(q, p, { lineType: 'elbow', fromSide: 'right', toSide: 'left' });
    f.shape('likely next tokens', 'rounded', 'white', 940, 355, 260, 44, 20);
    const a = f.shape('1. Read everything so far', 'rounded', 'orange', 60, 450, 320, 100, 24);
    const b = f.shape('2. Pick a likely next token', 'rounded', 'orange', 480, 450, 320, 100, 24);
    const c = f.shape('3. Add it, then go again', 'rounded', 'orange', 900, 450, 320, 100, 24);
    f.arrow(a, b);
    f.arrow(b, c);
    f.arrow(c, a, { lineType: 'elbow', fromSide: 'bottom', toSide: 'bottom' });
    f.shape('An LLM is autocomplete with billions of dials. A little randomness means a different answer each time.', 'rounded', 'yellow', 140, 610, 1000, 90, 24);
  });

  // 6 ---------------------------------------------------------------- tokens
  scene('6  Tokens', (f) => {
    f.shape('Your text is chopped into small chunks called tokens', 'rounded', 'white', 60, 40, 1160, 90, 34);
    const s1 = f.shape('Vibe coding is fun!', 'rounded', 'grey', 340, 170, 600, 80, 34);
    const row = (parts: string[], widths: number[], y: number, color: (i: number) => string, from: string) => {
      const total = widths.reduce((a, b) => a + b, 0) + (parts.length - 1) * 16;
      let x = (W - total) / 2;
      parts.forEach((p, i) => {
        const id = f.shape(p, 'square', color(i), x, y, widths[i], 100, 34);
        if (i === Math.floor(parts.length / 2)) f.arrow(from, id, { lineType: 'elbow', fromSide: 'bottom', toSide: 'top' });
        x += widths[i] + 16;
      });
    };
    row(['Vibe', ' coding', ' is', ' fun', '!'], [180, 240, 150, 170, 100], 320, (i) => ['blue', 'violet', 'pink', 'green', 'orange'][i], s1);
    const s2 = f.shape('unbelievable', 'rounded', 'grey', 440, 470, 400, 70, 32);
    row(['un', 'believ', 'able'], [140, 220, 180], 580, (i) => ['blue', 'violet', 'pink'][i], s2);
    f.sticky('Illustrative only. A real tokenizer splits text its own way. We’ll try one live.', 'grey', 60, 585, 280, 115, 18);
  });

  // 7 ---------------------------------------------------------------- training and cutoff
  scene('7  How it learned: training and the cutoff', (f) => {
    const s1 = f.shape('Stage 1: Pretraining. Reads a huge amount of text and practises predicting the next token.', 'rounded', 'blue', 60, 130, 360, 230, 24);
    const s2 = f.shape('Stage 2: Post-training. People give feedback so it learns to be helpful and follow instructions.', 'rounded', 'green', 460, 130, 360, 230, 24);
    const cut = f.shape('Knowledge cutoff. Training stops here. It knows nothing newer.', 'rounded', 'red', 860, 130, 360, 230, 24);
    f.arrow(s1, s2);
    f.arrow(s2, cut);
    f.shape('Like a student who studied until one day and never read the news again', 'rounded', 'white', 200, 400, 880, 80, 26);
    f.sticky('Why it matters: it may write code for an old version of a tool.', 'orange', 60, 520, 540, 160, 26);
    f.sticky('The fix: tell it your version, or paste in the current docs.', 'green', 680, 520, 540, 160, 26);
  });

  // 8 ---------------------------------------------------------------- context window
  scene('8  Context window: the desk', (f) => {
    f.shape('', 'rounded', 'yellow', 60, 60, 760, 440);
    f.shape('THE DESK = the context window', 'rounded', 'white', 80, 75, 420, 56, 26);
    f.sticky('Your messages', 'blue', 100, 160, 220, 130, 24);
    f.sticky('Your code', 'green', 350, 160, 220, 130, 24);
    f.sticky('Its replies', 'violet', 600, 160, 190, 130, 24);
    f.sticky('Your notes file', 'orange', 100, 320, 220, 130, 24);
    f.sticky('Not on the desk = it does not exist to the AI.', 'grey', 870, 60, 350, 200, 26);
    f.sticky('Long, messy chat: early details can slip off the desk.', 'pink', 870, 290, 350, 210, 26);
    f.shape('New chat = a clean desk. It has no idea who you are.', 'rounded', 'white', 60, 550, 440, 130, 24);
    f.sticky('Fix: short chats, plus a notes file. Put the right papers on the desk.', 'green', 540, 550, 680, 130, 26);
  });

  // 9 ---------------------------------------------------------------- hallucination
  scene('9  Why it lies (hallucination)', (f) => {
    const said = f.shape('Sure! Just use the function getMagicTotal() from the toolkit.', 'speech', 'pink', 60, 50, 640, 200, 28);
    const no = f.sticky('It sounds sure. That function does not exist.', 'red', 780, 60, 440, 180, 28);
    f.arrow(said, no);
    f.shape('It writes likely text. It does not look facts up or check its own work. Sounding right is not the same as being right.', 'rounded', 'yellow', 60, 300, 1160, 130, 28);
    f.sticky('Run it and see what actually happens.', 'green', 60, 480, 360, 190, 26);
    f.sticky('Ask it to write a test, then run the test.', 'green', 460, 480, 360, 190, 26);
    f.sticky('Check a package exists on the official site before installing.', 'green', 860, 480, 360, 190, 26);
  });

  // 10 --------------------------------------------------------------- tool loop
  scene('10  Tools and the agent loop', (f) => {
    const a = f.shape('1. You ask', 'rounded', 'blue', 60, 100, 300, 110, 28);
    const b = f.shape('2. The AI asks for a tool (read a file, run a command)', 'rounded', 'violet', 490, 40, 300, 130, 22);
    const c = f.shape('3. A normal program runs it', 'rounded', 'orange', 920, 100, 300, 110, 26);
    const d = f.shape('4. The result goes back to the AI', 'rounded', 'green', 790, 440, 300, 110, 24);
    const e = f.shape('5. The AI decides what to do next', 'rounded', 'pink', 230, 440, 300, 110, 24);
    f.arrow(a, b);
    f.arrow(b, c);
    f.arrow(c, d);
    f.arrow(d, e);
    f.arrow(e, b, { fromSide: 'top', toSide: 'bottom' });
    f.sticky('Repeat until the job is done = an agent', 'yellow', 60, 270, 300, 130, 24);
    f.shape('This is what is happening when your coding tool says “reading file” or “running command”.', 'rounded', 'white', 140, 600, 1000, 90, 22);
  });

  // 11 --------------------------------------------------------------- terms map
  scene('11  Where the other words fit', (f) => {
    const cards: Array<[string, string]> = [
      ['Tool: a button the AI can ask a program to press.', 'blue'],
      ['Agent: AI plus tools in a loop. An intern with a to-do list.', 'violet'],
      ['API: how a program sends a request to an AI and gets an answer. A waiter between you and the kitchen.', 'pink'],
      ['MCP: a standard plug so tools connect to AI the same way. USB-C for AI.', 'green'],
      ['Cloud vs local: running on someone else’s computers, or on your own.', 'orange'],
    ];
    cards.forEach(([t, c], i) => f.sticky(t, c, 40 + i * 245, 60, 225, 310, 22));
    f.shape('Each of these gets its own episode', 'rounded', 'white', 190, 440, 900, 110, 34);
    f.sticky('Next: what an API really is', 'yellow', 390, 590, 500, 90, 28);
  });

  // 12 --------------------------------------------------------------- five rules
  scene('12  The five rules', (f) => {
    const rules: Array<[string, string, number, number]> = [
      ['1. Be specific. Say what, for who, and what the result should look like.', 'yellow', 60, 40],
      ['2. Small steps. One change, then test it.', 'blue', 460, 40],
      ['3. Give it context. Your versions, plus your notes file.', 'green', 860, 40],
      ['4. Verify everything. Run it. Test it. Do not trust “done”.', 'pink', 260, 330],
      ['5. Messy chat? Start fresh with a short summary.', 'violet', 660, 330],
    ];
    rules.forEach(([t, c, x, y]) => f.sticky(t, c, x, y, 360, 250, 26));
    f.shape('Do these five and you will build better and waste less time.', 'rounded', 'white', 140, 610, 1000, 80, 28);
  });

  // ------------------------------------------------------------------ lay out the frames in a grid
  const ids = addSections(
    doc,
    undefined,
    frames.map((fr, i) => ({
      title: fr.title,
      x: (i % COLS) * (W + GAP_X),
      y: Math.floor(i / COLS) * (H + GAP_Y),
      width: W,
      height: H,
    })),
  );
  frames.forEach((fr, i) => fr.draw(new Frame(ids[i])));
  return { sections: ids.length, items };
}
