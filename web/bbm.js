import katex from './vendor/katex.js';
import { bbmMetrics } from './bbm-metrics.js';

// KaTeX 0.18.10 exposes builders for adding math atoms without enabling trusted TeX.
const compatibleVersion = '0.18.10';
if (katex.version !== compatibleVersion) {
  throw new Error('The bundled KaTeX version changed. Run the BBM regression tests before upgrading it.');
}
const { SymbolNode } = katex.__domTree;
const sampleMath = katex.__renderToDomTree('1').children[0];
function findNumber(node) {
  if (node.type === 'mn') return node;
  for (const child of node.children ?? []) {
    const number = findNumber(child);
    if (number) return number;
  }
}
const sampleNumber = findNumber(sampleMath);
const MathNode = sampleNumber.constructor;
const MathText = sampleNumber.children[0].constructor;
const atom = 'studioBbmAtom';
const families = { '\\mathbbm': 'bbm10', '\\mathbbmss': 'bbmss10', '\\mathbbmtt': 'bbmtt10' };

function alphabet(node, family) {
  if (Array.isArray(node)) return node.map(part => alphabet(part, family));
  if (!node || typeof node !== 'object' || typeof node.type !== 'string' || node.mode === 'text') return node;
  if (['mathord', 'textord'].includes(node.type) && /^[A-Za-z0-9]$/.test(node.text)) {
    if (!Object.hasOwn(bbmMetrics[family], node.text)) {
      throw new katex.ParseError('The bbm font supplies digits 1 and 2', node.loc);
    }
    return { type: atom, mode: 'math', text: node.text, family };
  }
  return Object.fromEntries(Object.entries(node).map(([key, value]) =>
    [key, key === 'loc' ? value : alphabet(value, family)]));
}

katex.__defineFunction({
  type: atom,
  names: Object.keys(families),
  numArgs: 1,
  allowedInArgument: true,
  allowedInMath: true,
  handler: ({ funcName }, [body]) => alphabet(body, families[funcName]),
  htmlBuilder(group, options) {
    const family = group.family === 'bbm10' ? (['bbm10', 'bbm10', 'bbm7', 'bbm5'][options.style.size]) : group.family;
    const [height, depth, italic, width] = bbmMetrics[family][group.text];
    const color = options.getColor();
    const glyph = new SymbolNode(group.text, height, depth, italic, 0, width,
      ['mord', 'studio-' + family], color ? { color } : {});
    glyph.maxFontSize = options.sizeMultiplier;
    return glyph;
  },
  mathmlBuilder(group) {
    const node = new MathNode('mi', [new MathText(group.text)]);
    node.setAttribute('mathvariant', 'double-struck');
    return node;
  },
});

export default katex;
