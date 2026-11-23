// Runs inside Deno with every permission denied: no network, files, env or subprocesses.
// The only way out is the `skel` proxy, whose calls travel to the supervisor over stdout/stdin.
// Protocol, one JSON object per line:
//   supervisor -> sandbox: {type:"code", code} first, then {type:"result", id, ok, value|error}
//   sandbox -> supervisor: {type:"call", id, method, args}, {type:"log", text}, {type:"done", ok, value?, error?}

const encoder = new TextEncoder()
const send = (message: unknown) => Deno.stdout.writeSync(encoder.encode(JSON.stringify(message) + '\n'))

const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
let nextId = 1

const skel = new Proxy({}, {
  get: (_, method) => (...args: unknown[]) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    send({ type: 'call', id, method: String(method), args })
  }),
})

const format = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2))
const log = (...args: unknown[]) => send({ type: 'log', text: args.map(format).join(' ') })
globalThis.console.log = log
globalThis.console.info = log
globalThis.console.warn = log
globalThis.console.error = log

async function run(code: string) {
  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
    const value = await new AsyncFunction('skel', code)(skel)
    send({ type: 'done', ok: true, value })
  } catch (error) {
    send({ type: 'done', ok: false, error: error instanceof Error ? error.message : String(error) })
  }
}

let buffer = ''
const decoder = new TextDecoder()
for await (const chunk of Deno.stdin.readable) {
  buffer += decoder.decode(chunk, { stream: true })
  let newline
  while ((newline = buffer.indexOf('\n')) >= 0) {
    const message = JSON.parse(buffer.slice(0, newline))
    buffer = buffer.slice(newline + 1)
    if (message.type === 'code') run(message.code)
    else if (message.type === 'result') {
      const call = pending.get(message.id)
      pending.delete(message.id)
      if (message.ok) call?.resolve(message.value)
      else call?.reject(new Error(message.error))
    }
  }
}
