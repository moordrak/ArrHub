// The encrypted connection between ArrHub and an ArrHub agent: TLS with a pre-shared key made from the agent's token.
// Both sides prove that they know the token, it never travels over the network, and no certificates are needed.
'use strict';

const crypto = require('crypto');

const AGENT_PORT = 8687;
const IDENTITY = 'arrhub';
const TLS = { ciphers: 'ECDHE-PSK-CHACHA20-POLY1305:ECDHE-PSK-AES256-CBC-SHA384', minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' };
const pskOf = token => crypto.createHash('sha256').update('arrhub-agent:' + token).digest();
// short tokens could be guessed from a recorded connection
const tokenOk = token => /^[\w-]{32,128}$/.test(String(token || ''));

const serverTls = token => { const psk = pskOf(token); return { ...TLS, pskCallback: (socket, id) => (id === IDENTITY ? psk : null) }; };
// agent: false – never reuse a connection that was opened with another token
const clientTls = token => { const psk = pskOf(token); return { ...TLS, agent: false, checkServerIdentity: () => undefined, pskCallback: () => ({ psk, identity: IDENTITY }) }; };

module.exports = { AGENT_PORT, tokenOk, serverTls, clientTls };
