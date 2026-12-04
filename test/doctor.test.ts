import test from 'node:test';
import assert from 'node:assert/strict';
import { installHint } from '../src/pipeline/doctor.js';

test('windows hints use winget', () => {
  assert.match(installHint('ffmpeg', 'win32') ?? '', /winget install Gyan\.FFmpeg/);
  assert.match(installHint('chrome', 'win32') ?? '', /winget/);
});

test('linux hints use the package manager', () => {
  assert.match(installHint('ffmpeg', 'linux') ?? '', /apt install ffmpeg/);
  assert.match(installHint('python+edge-tts', 'linux') ?? '', /pip install edge-tts/);
});

test('macOS hints use brew where relevant', () => {
  assert.match(installHint('chrome', 'darwin') ?? '', /brew install --cask google-chrome/);
});

test('unknown checks return null', () => {
  assert.equal(installHint('nope', 'linux'), null);
});

test('llm config hint copies the example file', () => {
  assert.match(installHint('llm config', 'win32') ?? '', /llm\.example\.yaml/);
});
