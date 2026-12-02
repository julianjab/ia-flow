// Imprime la vista de ejemplo (los fixtures) para validarla con el parser del kit de pulse-term:
//   bun test/dump-view.ts 'is:need repo:core' 880 | <kitcheck> kit   (vacío: Activas)
import { DEFAULTS } from '../src/config.js'
import { buildCards } from '../src/model/cards.js'
import { emptySnapshot } from '../src/model/snapshot.js'
import { runnerView } from '../src/view/runner.js'
import { detail, epic, inbox, NOW, tasks } from './fixtures.js'

const t = tasks()
const snap = {
  ...emptySnapshot('http://runner'),
  at: NOW,
  runner: { url: 'http://runner', live: true, slow: false, version: '0.41.2' },
  cards: buildCards(t, inbox(), new Map(t.tasks.map((x) => [x.ref, detail(x.ref)]))),
  epics: { 'la-haus/subscriptions#2440': epic() },
  explains: { 'la-haus/lh-seller#4858': 'El implementer salió con ci_failed 3 veces seguidas.' },
}
const [query, width] = process.argv.slice(2)
console.log(
  JSON.stringify(
    runnerView({
      snap,
      query: query ?? '',
      cfg: DEFAULTS,
      now: NOW,
      width: Number(width) || undefined,
    }),
  ),
)
