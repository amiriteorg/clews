import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { byMeaning, openModel } from '../src/meaning.ts'

/** A model of four word pieces with four numbers each. */
function model() {
  const dir = mkdtempSync(join(tmpdir(), 'clews-')), vocab = { volcano: 0, summer: 1, cold: 2, '##s': 3 }
  const head = Buffer.from(JSON.stringify({ embeddings: { dtype: 'F32', shape: [4, 4], data_offsets: [0, 64] } })), size = Buffer.alloc(8)
  size.writeBigUInt64LE(BigInt(head.length))
  writeFileSync(join(dir, 'model.safetensors'), Buffer.concat([size, head, Buffer.from(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]).buffer)]))
  writeFileSync(join(dir, 'tokenizer.json'), JSON.stringify({ model: { vocab } }))
  const made = openModel(dir)!
  rmSync(dir, { recursive: true, force: true })
  return made
}

test('a text is the average of its word pieces, and unknown words count for nothing', () => {
  const { embed } = model()
  assert.deepEqual([...embed('Volcáno, xyz')], [1, 0, 0, 0])
  assert.deepEqual([...embed('volcanos')].map(x => +x.toFixed(3)), [.707, 0, 0, .707])
  assert.deepEqual([...embed('xyz')], [0, 0, 0, 0])
})

test('a concept is found by what it caused', () => {
  const texts = ['volcano', 'volcano', 'summer cold'], fame = () => 1
  const find = byMeaning(model(), texts, { from: [1], dest: [2], weight: [1] }, fame)
  assert.deepEqual(find('volcano summer', 2), [1, 2])
  assert.deepEqual(find('xyz', 3), [])
})

test('without the model file there is no meaning search', () => assert.equal(openModel(tmpdir()), undefined))
