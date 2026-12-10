import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countNodes } from '../lib/docs-diagrams.ts';

test('TC-2304 a flowchart counts each node once, also with labels, groups and "&"', () => {
  const body = [
    'flowchart LR',
    '  subgraph S[Group]',
    '    A[a] -->|label| B[b]',
    '  end',
    '  B --> C[c] & D[d]',
    '  A -.-> D',
    '  classDef x fill:#fff,stroke:#000,color:#000',
    '  class A,B x',
  ];
  assert.equal(countNodes(body), 4);
});

test('TC-2304 a sequence diagram counts its participants and the names in its messages', () => {
  const body = ['sequenceDiagram', '  participant U as User', '  actor P', '  U->>E: start', '  E-->>P: done', '  Note over U,P: text'];
  assert.equal(countNodes(body), 3);
});

test('TC-2304 a state diagram counts its states and not the start and end marks', () => {
  assert.equal(countNodes(['stateDiagram-v2', '  [*] --> A', '  A --> B', '  B --> [*]']), 2);
});

test('TC-2304 a diagram of another type counts no node', () => {
  assert.equal(countNodes(['pie', '  "a": 1']), 0);
  assert.equal(countNodes([]), 0);
});
