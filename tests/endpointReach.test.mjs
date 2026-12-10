/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { endpointFlag, endpointReach, staysOffInternet } from '../src/endpointReach.mjs';

test('An endpoint is on this computer, on the person\'s network, or on the internet, read from its address alone', () => {
    const cases = {
        'http://127.0.0.1:11434': 'thisComputer',
        'http://localhost:11434': 'thisComputer',
        'http://[::1]:11434': 'thisComputer',
        'http://127.1.2.3': 'thisComputer',
        'http://ollama.localhost': 'thisComputer',
        'http://192.168.1.20:11434': 'network',
        'http://10.0.0.5': 'network',
        'http://172.16.0.1': 'network',
        'http://172.31.255.255': 'network',
        'http://169.254.10.1': 'network',
        'http://100.101.102.103': 'network',
        'http://[fd12:3456::1]': 'network',
        'http://[fe80::1]': 'network',
        'http://workstation.local:11434': 'network',
        'http://gpu-box:11434': 'network',
        'http://nas.home.arpa': 'network',
        'http://172.32.0.1': 'internet',
        'http://8.8.8.8': 'internet',
        'http://[2001:db8::1]': 'internet',
        'https://api.openai.com': 'internet',
        'http://ollama.example.com:11434': 'internet',
        'http://192.168.1.20.example.com': 'internet'
    };
    for (const [endpoint, reach] of Object.entries(cases)) assert.equal(endpointReach(endpoint), reach, endpoint);
    assert.equal(endpointReach('not an address'), null);
    assert.equal(endpointReach(''), null);
});

test('Settings flags plain HTTP across the internet, and an Ollama on the internet, and nothing else', () => {
    assert.equal(endpointFlag('http://ollama.example.com:11434', 'local'), 'unencrypted');
    assert.equal(endpointFlag('http://api.example.com/v1', 'online'), 'unencrypted');
    assert.equal(endpointFlag('https://ollama.example.com', 'local'), 'internet');
    assert.equal(endpointFlag('https://api.openai.com', 'online'), null, 'A hosted provider at its own address is not flagged.');
    assert.equal(endpointFlag('http://192.168.1.20:11434', 'local'), null);
    assert.equal(endpointFlag('http://127.0.0.1:11434', 'local'), null);
    assert.equal(endpointFlag('not an address', 'local'), null);
});

test('Only a local provider on this computer or the person\'s network keeps a confidential project off the internet', () => {
    assert.equal(staysOffInternet('local', 'http://127.0.0.1:11434'), true);
    assert.equal(staysOffInternet('local', ''), true);
    assert.equal(staysOffInternet('local', 'http://192.168.1.20:11434'), true);
    assert.equal(staysOffInternet('local', 'https://ollama.example.com'), false);
    assert.equal(staysOffInternet('online', 'http://127.0.0.1:8080'), false, 'A hosted provider counts as hosted wherever it is reached.');
});
