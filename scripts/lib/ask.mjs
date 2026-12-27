// Ask a question at the keyboard. `secret` shows nothing of what is typed, not even how long it is.
import readline from 'node:readline'

export async function askAt ({ input, output }, text, secret, onStop) {
  const rl = readline.createInterface({ input, output, terminal: true })
  rl.on('SIGINT', () => { rl.close(); onStop() })
  const answer = new Promise(resolve => rl.question(text, resolve))
  if (secret) {
    rl._writeToOutput = () => {}
    rl._refreshLine = () => {}          // else a window that changes size, or a backspace, wipes the question and it looks as if nothing is being asked
  }
  const given = await answer
  rl.close()
  if (secret) output.write('\n')
  return given
}
