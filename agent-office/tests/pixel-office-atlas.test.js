const assert = require('assert');
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const rendererPath = path.join(repoRoot, 'public', 'pixel-office.js');
const isoRoot = path.join(repoRoot, 'public', 'assets', 'iso-office-v1');

describe('pixel office isometric renderer integration', () => {
  it('keeps the generated isometric asset manifest contract intact', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(isoRoot, 'manifest.json'), 'utf8'));
    const characterPaths = Object.values(manifest.characters);
    const backgroundPaths = Object.values(manifest.backgrounds);

    assert.strictEqual(characterPaths.length, 30);
    assert.strictEqual(backgroundPaths.length, 2);
    for (const relPath of characterPaths) {
      assert.match(relPath, /^characters\/char-[a-z]+-(idle|walk|work|talk|sleep)-01\.png$/);
      assert.ok(fs.existsSync(path.join(isoRoot, relPath)));
    }
    for (const relPath of backgroundPaths) {
      assert.match(relPath, /^backgrounds\/office-(dark|warm)-zones-01\.png$/);
      assert.ok(fs.existsSync(path.join(isoRoot, relPath)));
    }
  });

  it('loads and draws the isometric office with KST auto switching and labels', () => {
    const source = fs.readFileSync(rendererPath, 'utf8');

    assert.match(source, /ISO_OFFICE_MANIFEST_URL/);
    assert.match(source, /function loadIsoAssets\(/);
    assert.match(source, /function getIsoThemeForKstHour\(/);
    assert.match(source, /timeZone: 'Asia\/Seoul'/);
    assert.match(source, /function drawIsoBackground\(/);
    assert.match(source, /ISO_MEETING_ROOM_ANCHORS/);
    assert.match(source, /function drawMeetingRoomOverlays\(/);
    assert.match(source, /function drawIsoCharacter\(/);
    assert.match(source, /function drawAgentLabel\(/);
    assert.match(source, /function getPureAgentLabel\(/);
    assert.match(source, /officeZone: normalizeOfficeZone/);
    assert.match(source, /meetingRooms = collectMeetingRooms/);
    assert.match(source, /function getAgentSpriteState\(/);
    assert.match(source, /ctx\.drawImage\(background/);
    assert.match(source, /ctx\.drawImage\(sprite/);
  });
});
