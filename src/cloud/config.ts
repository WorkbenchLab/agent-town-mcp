export const project = 'my-casual-play-agent-town'
export const front = 'https://' + project + '.pages.dev'
export const site = 'https://agent-town.hiago138.workers.dev'
export const roomSocket = site.replace('https:', 'wss:') + '/room'
export const accountDir = ['.config', 'agent-town']
export const localAddress = '127.0.0.1'
export const localOrigin = (port: number) => 'http://' + localAddress + ':' + port
// Intervalo entre envios automáticos de um computador.
export const syncEvery = 5 * 60 * 1000
// Diz ao servidor que este conector já respeita o intervalo.
export const paceHeader = 'X-Agent-Town-Pace'
