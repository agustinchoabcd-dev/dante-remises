import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const source = await readFile(fileURLToPath(new URL('./dante-map.js', import.meta.url)), 'utf8');
const sandbox = { window: {} };
vm.runInNewContext(source, sandbox, { filename: 'dante-map.js' });
const DanteMap = sandbox.window.DanteMap;

function stops(expression) {
  assert.equal(expression[0], 'interpolate');
  assert.deepEqual(Array.from(expression[1]), ['linear']);
  assert.deepEqual(Array.from(expression[2]), ['line-progress']);
  const values = [];
  for (let index = 3; index < expression.length; index += 2) values.push(expression[index]);
  assert.equal((expression.length - 3) % 2, 0, 'cada stop debe tener su color');
  return values;
}

function assertStrictlyIncreasing(values, label) {
  for (let index = 1; index < values.length; index++) {
    assert.ok(Number.isFinite(values[index]), label + ': stop no finito');
    assert.ok(values[index] > values[index - 1],
      label + ': stops no estrictamente crecientes: ' + values.join(', '));
  }
}

test('buildProgressGradient genera stops estrictamente crecientes en límites y extremos', () => {
  const cases = [0, 0.000001, 0.001, 0.01, 0.018, 0.019, 0.5, 0.981, 0.982, 0.99, 0.999, 1];
  for (const progress of cases) {
    const expression = DanteMap.buildProgressGradient(progress);
    const positions = stops(expression);
    assert.equal(positions[0], 0, 'debe comenzar en line-progress 0');
    assert.equal(positions.at(-1), 1, 'debe terminar en line-progress 1');
    assertStrictlyIncreasing(positions, 'progress=' + progress);
  }
});

test('buildProgressGradient mantiene gradiente válido en 10.001 valores del recorrido', () => {
  for (let index = 0; index <= 10000; index++) {
    const progress = index / 10000;
    assertStrictlyIncreasing(
      stops(DanteMap.buildProgressGradient(progress)),
      'progress=' + progress
    );
  }
});

test('buildMovingGradient conserva stops válidos en 10.001 valores del recorrido', () => {
  for (let index = 0; index <= 10000; index++) {
    const progress = index / 10000;
    assertStrictlyIncreasing(
      stops(DanteMap.buildMovingGradient(progress, '#14532d', '#4ade80')),
      'moving progress=' + progress
    );
  }
});
