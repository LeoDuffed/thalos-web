// Se ejecuta SOLO contra el emulador local. No usa credenciales reales ni escribe en la nube.
// Inicia primero el emulador oficial de Realtime Database en 127.0.0.1:9005.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parseUartSnapshot } from '../../src/lib/uart.ts'
import { parseUartThermal } from '../../src/lib/uart-thermal.ts'

const base = 'http://127.0.0.1:9005'
const namespace = 'demo-thalos-rules'
const writerUid = 'zAvi8jSz0eSn5T0vL4ECA1nQGns1'
const device = '/telemetry/devices/robot-01'
const radarPath = `${device}/sensors/ld2450`
const rules = await readFile(new URL('../database.rules.json', import.meta.url), 'utf8')
function token(uid, provider = 'password') {
  const now = Math.floor(Date.now() / 1000)
  const json64 = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${json64({ alg: 'none', typ: 'JWT' })}.${json64({
    iss: `https://securetoken.google.com/${namespace}`, aud: namespace,
    auth_time: now, user_id: uid, sub: uid, iat: now, exp: now + 3600,
    firebase: { identities: {}, sign_in_provider: provider },
  })}.`
}
const writer = token(writerUid)
const anonymous = token('web-reader', 'anonymous')
const other = token('other-account')
async function request(path, method, data, auth) {
  const url = new URL(`${path}.json`, base)
  url.searchParams.set('ns', namespace)
  if (auth && auth !== 'owner') url.searchParams.set('auth', auth)
  return fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(auth === 'owner' ? { Authorization: 'Bearer owner' } : {}) },
    ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
  })
}
async function allowed(path, method, data, auth) {
  const response = await request(path, method, data, auth)
  const text = await response.text()
  assert.equal(response.status, 200, `${method} ${path}: ${text}`)
  return text ? JSON.parse(text) : null
}
async function denied(path, method, data, auth) {
  const response = await request(path, method, data, auth)
  const text = await response.text()
  assert.equal(response.status, 401, `${method} ${path} should be denied: ${text}`)
}
const target = { active: true, xMm: -782, yMm: 1713, speedCms: -16, resolutionMm: 320 }
const radar = (targets = { 1: target }) => ({ model: 'HLK-LD2450', source: 'sensor', updatedAt: Date.now(), sequence: 42, targetCount: Object.keys(targets).length, ...(Object.keys(targets).length ? { targets } : {}) })
const status = () => ({ lastSeenAt: { '.sv': 'timestamp' }, firmware: 'test/1.0', wifiRssiDbm: -50 })

test('Firebase rules enforce reader/device boundaries and valid radar/thermal frames', async t => {
  await allowed('/.settings/rules', 'PUT', JSON.parse(rules), 'owner')
  await allowed('', 'PUT', null, 'owner')
  await t.test('writer can atomically publish heartbeat and radar', async () => {
    await allowed(device, 'PATCH', { status: status(), 'sensors/ld2450': radar() }, writer)
  })
  await t.test('anonymous web reader can read telemetry but cannot write', async () => {
    await allowed('/telemetry', 'GET', undefined, anonymous)
    await denied(device, 'PATCH', { status: status() }, anonymous)
    await denied(radarPath, 'PUT', radar(), anonymous)
  })
  await t.test('unauthenticated and other accounts cannot write', async () => {
    await denied('/telemetry', 'GET')
    await denied(radarPath, 'PUT', radar())
    await denied(radarPath, 'PUT', radar(), other)
  })
  await t.test('writer cannot access other robots, events or unrelated paths', async () => {
    await denied('/telemetry/devices/robot-02/status', 'PUT', status(), writer)
    await denied('/telemetry/events/x', 'PUT', { timestamp: Date.now() }, writer)
    await denied('/robots/x', 'PUT', { arbitrary: true }, writer)
    await denied(`${device}/password`, 'PUT', 'secret', writer)
  })
  await t.test('writer can send three targets, then zero without ghost slots', async () => {
    await allowed(radarPath, 'PUT', radar({ 1: target, 2: target, 3: target }), writer)
    await allowed(radarPath, 'PUT', radar({}), writer)
    const actual = await allowed(radarPath, 'GET', undefined, anonymous)
    assert.equal(actual.targetCount, 0)
    assert.equal(actual.targets, undefined)
  })
  await t.test('count mismatches, invalid slots, empty targets and fake sources are denied', async () => {
    await denied(radarPath, 'PUT', { ...radar(), targetCount: 0 }, writer)
    await denied(radarPath, 'PUT', radar({ 4: target }), writer)
    await denied(radarPath, 'PUT', radar({ 1: { active: true, xMm: 0, yMm: 0, speedCms: 0, resolutionMm: 0 } }), writer)
    await denied(radarPath, 'PUT', { ...radar(), source: 'simulated' }, writer)
  })
  await t.test('partial target deletion cannot bypass count validation', async () => {
    await allowed(radarPath, 'PUT', radar(), writer)
    await denied(`${radarPath}/targets/1`, 'DELETE', undefined, writer)
    await denied(`${radarPath}/targetCount`, 'DELETE', undefined, writer)
  })
  await t.test('invalid numbers, timestamps and extra fields are denied', async () => {
    await denied(radarPath, 'PUT', radar({ 1: { ...target, xMm: 0.5 } }), writer)
    await denied(radarPath, 'PUT', radar({ 1: { ...target, speedCms: -32768 } }), writer)
    await denied(radarPath, 'PUT', radar({ 1: { ...target, resolutionMm: 65536 } }), writer)
    await denied(radarPath, 'PUT', { ...radar(), updatedAt: Date.now() - 60000 }, writer)
    await denied(radarPath, 'PUT', { ...radar(), updatedAt: Date.now() + 60000 }, writer)
    await denied(radarPath, 'PUT', { ...radar(), password: 'secret' }, writer)
    await denied(`${device}/status`, 'PUT', { ...status(), wifiRssiDbm: 'bad' }, writer)
    await denied(`${device}/status`, 'PUT', { ...status(), password: 'secret' }, writer)
  })
  await t.test('required fields and complete nodes cannot be deleted', async () => {
    await denied(`${device}/status/lastSeenAt`, 'DELETE', undefined, writer)
    await denied(`${device}/status`, 'DELETE', undefined, writer)
    await denied(radarPath, 'DELETE', undefined, writer)
  })
  await t.test('heartbeat without radar preserves the previous measurement time', async () => {
    await allowed(radarPath, 'PUT', radar(), writer)
    const before = await allowed(radarPath, 'GET', undefined, anonymous)
    await allowed(device, 'PATCH', { status: status() }, writer)
    const after = await allowed(radarPath, 'GET', undefined, anonymous)
    assert.deepEqual(after, before)
  })
  const thermalPath = `${device}/sensors/amg8831`
  const thermal = (changes = {}) => ({ model: 'AMG8831', source: 'sensor', unit: 'centicelsius', width: 8, height: 8, updatedAt: Date.now(), sequence: 9, pixels: Array.from({ length: 64 }, (_, i) => i === 0 ? -25 : 2000 + i * 25), ...changes })
  await t.test('thermal writer publishes 64 pixels atomically without replacing radar', async () => {
    await allowed(radarPath, 'PUT', radar(), writer)
    const before = await allowed(radarPath, 'GET', undefined, anonymous)
    const data = thermal()
    await allowed(device, 'PATCH', { status: status(), 'sensors/amg8831': data }, writer)
    assert.deepEqual(await allowed(thermalPath, 'GET', undefined, anonymous), data)
    assert.deepEqual(await allowed(radarPath, 'GET', undefined, anonymous), before)
  })
  await t.test('thermal frames require all 64 pixels and reject additional indexes', async () => {
    for (const length of [0, 63, 65]) await denied(thermalPath, 'PUT', thermal({ pixels: Array(length).fill(2500) }), writer)
    const missing = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [i, 2500]))
    delete missing[10]
    await denied(thermalPath, 'PUT', thermal({ pixels: missing }), writer)
    const extra = { ...Object.fromEntries(Array.from({ length: 64 }, (_, i) => [i, 2500])), '01': 2500 }
    await denied(thermalPath, 'PUT', thermal({ pixels: extra }), writer)
    await denied(`${thermalPath}/pixels/0`, 'DELETE', undefined, writer)
    await denied(`${thermalPath}/pixels`, 'DELETE', undefined, writer)
    await denied(thermalPath, 'DELETE', undefined, writer)
  })
  await t.test('thermal source, unit, dimensions, timestamps and values are validated', async () => {
    for (const changes of [{ model: 'other' }, { source: 'simulated' }, { unit: 'celsius' }, { width: 7 }, { height: 9 }, { updatedAt: Date.now() - 60000 }, { updatedAt: Date.now() + 60000 }, { sequence: -1 }, { sequence: 4294967296 }, { password: 'secret' }]) {
      await denied(thermalPath, 'PUT', thermal(changes), writer)
    }
    for (const value of [null, '2500', true, 2500.5, -51201, 51176]) {
      await denied(thermalPath, 'PUT', thermal({ pixels: [value, ...Array(63).fill(2500)] }), writer)
    }
    await allowed(thermalPath, 'PUT', thermal({ pixels: Array(64).fill(0) }), writer)
  })
  await t.test('thermal writes are limited to the device account and robot', async () => {
    await denied(thermalPath, 'PUT', thermal())
    await denied(thermalPath, 'PUT', thermal(), anonymous)
    await denied(thermalPath, 'PUT', thermal(), other)
    await denied('/telemetry/devices/robot-02/sensors/amg8831', 'PUT', thermal(), writer)
  })
  await t.test('heartbeat preserves thermal capture time and incomplete patches are atomic', async () => {
    await allowed(thermalPath, 'PUT', thermal(), writer)
    const before = await allowed(thermalPath, 'GET', undefined, anonymous)
    await allowed(device, 'PATCH', { status: status() }, writer)
    assert.deepEqual(await allowed(thermalPath, 'GET', undefined, anonymous), before)
    const previousStatus = await allowed(`${device}/status`, 'GET', undefined, anonymous)
    await denied(device, 'PATCH', { status: status(), 'sensors/amg8831': thermal({ pixels: [2500] }) }, writer)
    assert.deepEqual(await allowed(`${device}/status`, 'GET', undefined, anonymous), previousStatus)
    assert.deepEqual(await allowed(thermalPath, 'GET', undefined, anonymous), before)
  })

  const uartPath = `${device}/uart`
  const uartStatus = () => ({ session: '0123456789abcdef', updatedAt: { '.sv': 'timestamp' }, lastReceivedAt: Date.now(), lastSequence: 1, receivedBytes: 5, publishedBytes: 5, droppedBytes: 0, uartErrors: 0, queueDepth: 0 })
  const uartChunk = (sequence = 1, changes = {}) => ({ session: '0123456789abcdef', sequence, encoding: 'base64', data: 'aG9sYQo=', byteLength: 5, receivedAt: Date.now(), ...changes })
  await t.test('UART publishes heartbeat, statistics and bytes atomically without replacing sensors', async () => {
    const before = await allowed(thermalPath, 'GET', undefined, anonymous)
    await allowed(device, 'PATCH', { status: status(), 'uart/status': uartStatus(), 'uart/chunks/1': uartChunk() }, writer)
    const actual = await allowed(uartPath, 'GET', undefined, anonymous)
    assert.equal(actual.chunks[1].data, 'aG9sYQo=')
    assert.deepEqual(await allowed(thermalPath, 'GET', undefined, anonymous), before)
    await allowed(`${uartPath}/chunks/1`, 'PUT', uartChunk(129), writer)
    assert.equal((await allowed(`${uartPath}/chunks/1`, 'GET', undefined, anonymous)).sequence, 129)
  })
  await t.test('VL and all 64 AMG pixels cross existing UART rules without new permissions', async () => {
    const pixels = Array.from({ length: 64 }, (_, i) => i === 0 ? -25 : 2000 + i * 25)
    const text = 'VL Centro: 42 mm | edad=10 ms\r\n' +
      `AMG8831 seq=7 age=12 ms pixels_cc=${JSON.stringify(pixels)}\r\n`
    const bytes = Buffer.from(text)
    const receivedAt = Date.now()
    const patch = { status: status(), 'uart/status': { ...uartStatus(),
      receivedBytes: bytes.length, publishedBytes: bytes.length,
      lastSequence: Math.ceil(bytes.length / 192) } }
    for (let offset = 0, sequence = 1; offset < bytes.length; offset += 192, sequence++) {
      const block = bytes.subarray(offset, offset + 192)
      patch[`uart/chunks/${sequence % 128}`] = uartChunk(sequence, {
        data: block.toString('base64'), byteLength: block.length, receivedAt,
      })
    }
    await allowed(device, 'PATCH', patch, writer)
    const raw = await allowed(uartPath, 'GET', undefined, anonymous)
    const snapshot = parseUartSnapshot(raw)
    assert.equal(snapshot.invalidPackets, 0)
    const decoded = parseUartThermal(snapshot)
    assert.deepEqual(decoded.reading.pixels, pixels.map(value => value / 100))
    assert.equal(decoded.reading.sequence, 7)
    assert.equal(decoded.reading.updatedAt, receivedAt - 12)
    await denied(device, 'PATCH', patch, anonymous)
    await denied(device, 'PATCH', patch, other)
  })
  const heartbeat = (changes = {}) => ({ session: '0123456789abcdef', sequence: 1,
    updatedAt: { '.sv': 'timestamp' }, message: 'ESP32-C6 comunicada con Firebase', ...changes })
  await t.test('connection heartbeat works with no UART bytes and preserves sensor captures and history', async () => {
    const before = await allowed(thermalPath, 'GET', undefined, anonymous)
    const chunks = await allowed(`${uartPath}/chunks`, 'GET', undefined, anonymous)
    await allowed(device, 'PATCH', { status: status(), 'uart/status': { ...uartStatus(), lastReceivedAt: 0,
      lastSequence: 0, receivedBytes: 0, publishedBytes: 0 }, 'uart/heartbeat': heartbeat() }, writer)
    const actual = await allowed(uartPath, 'GET', undefined, anonymous)
    assert.equal(actual.heartbeat.message, 'ESP32-C6 comunicada con Firebase')
    assert.equal(actual.heartbeat.sequence, 1)
    assert.equal(actual.status.receivedBytes, 0)
    assert.equal(actual.status.lastReceivedAt, 0)
    assert.deepEqual(actual.chunks, chunks)
    assert.deepEqual(await allowed(thermalPath, 'GET', undefined, anonymous), before)
    await allowed(`${uartPath}/heartbeat`, 'PUT', heartbeat({ sequence: 2 }), writer)
    assert.equal((await allowed(`${uartPath}/heartbeat`, 'GET', undefined, anonymous)).sequence, 2)
  })
  await t.test('connection heartbeat rejects readers, malformed data and deletions', async () => {
    for (const auth of [undefined, anonymous, other]) await denied(`${uartPath}/heartbeat`, 'PUT', heartbeat(), auth)
    await denied('/telemetry/devices/robot-02/uart/heartbeat', 'PUT', heartbeat(), writer)
    for (const change of [{ sequence: 0 }, { sequence: 1.5 }, { session: 'bad' }, { updatedAt: Date.now() - 60000 },
      { message: 'WiFi conectado' }, { password: 'secret' }])
      await denied(`${uartPath}/heartbeat`, 'PUT', heartbeat(change), writer)
    await denied(`${uartPath}/heartbeat/message`, 'DELETE', undefined, writer)
    await denied(`${uartPath}/heartbeat`, 'DELETE', undefined, writer)
  })
  await t.test('UART writer is restricted to the device, canonical slots and bounded payloads', async () => {
    for (const auth of [undefined, anonymous, other]) await denied(`${uartPath}/chunks/2`, 'PUT', uartChunk(2), auth)
    await denied('/telemetry/devices/robot-02/uart/chunks/1', 'PUT', uartChunk(), writer)
    for (const slot of ['128', '999', '01', '-1', 'anything']) await denied(`${uartPath}/chunks/${slot}`, 'PUT', uartChunk(), writer)
    for (const changes of [{ sequence: -1 }, { session: 'bad' }, { encoding: 'text' }, { data: '====' }, { data: '' }, { byteLength: 193 }, { byteLength: 3 }, { receivedAt: Date.now() + 60000 }, { password: 'secret' }])
      await denied(`${uartPath}/chunks/2`, 'PUT', uartChunk(2, changes), writer)
    await allowed(`${uartPath}/chunks/2`, 'PUT', uartChunk(2, { receivedAt: Date.now() - 60000 }), writer)
  })
  await t.test('UART rejects invalid statistics, missing fields, deletions and unrelated children', async () => {
    for (const changes of [{ queueDepth: 65 }, { droppedBytes: -1 }, { uartErrors: 1.5 }, { updatedAt: Date.now() - 60000 }, { password: 'secret' }])
      await denied(`${uartPath}/status`, 'PUT', { ...uartStatus(), ...changes }, writer)
    await denied(`${uartPath}/password`, 'PUT', 'secret', writer)
    await denied(`${uartPath}/status`, 'DELETE', undefined, writer)
    await denied(`${uartPath}/chunks/1/data`, 'DELETE', undefined, writer)
    await denied(`${uartPath}/chunks/1`, 'DELETE', undefined, writer)
    await denied(uartPath, 'DELETE', undefined, writer)
  })

})
