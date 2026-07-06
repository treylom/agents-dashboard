const { expect } = require('chai');
const path = require('path');
const { readTeam, readWorker, readLogs, readFiles, listActive } = require('../api/team-runtime');

const FIXTURE = path.join(__dirname, 'fixtures', 'runtime');
const TEAM_ID = 'test.fixture.1';

describe('team-runtime reader', () => {
  it('reads team.json', async () => {
    const t = await readTeam(TEAM_ID, FIXTURE);
    expect(t.team_id).to.equal(TEAM_ID);
    expect(t.nodes).to.have.lengthOf(1);
    expect(t.teammate_mode).to.equal('tmux');
  });

  it('reads worker.json', async () => {
    const w = await readWorker(TEAM_ID, 'lead', FIXTURE);
    expect(w.status).to.equal('running');
    expect(w.phase_name).to.equal('EXECUTE');
  });

  it('reads log tail', async () => {
    const { lines } = await readLogs(TEAM_ID, 'lead', 10, FIXTURE);
    expect(lines).to.have.lengthOf(2);
    expect(lines[0].msg).to.equal('start');
    expect(lines[1].msg).to.equal('phase 2');
  });

  it('returns empty for missing files', async () => {
    const { lines } = await readLogs(TEAM_ID, 'missing-role', 10, FIXTURE);
    expect(lines).to.have.lengthOf(0);
    const { files } = await readFiles(TEAM_ID, 'missing-role', FIXTURE);
    expect(files).to.have.lengthOf(0);
  });

  it('rejects path-traversal team_id', async () => {
    let err;
    try { await readTeam('../etc', FIXTURE); } catch (e) { err = e; }
    expect(err).to.exist;
    expect(err.code).to.equal('EINVAL');
  });

  it('rejects path-traversal role', async () => {
    let err;
    try { await readWorker(TEAM_ID, '../../secret', FIXTURE); } catch (e) { err = e; }
    expect(err).to.exist;
    expect(err.code).to.equal('EINVAL');
  });

  it('listActive returns active + recent', async () => {
    const result = await listActive(FIXTURE);
    expect(result).to.have.property('active');
    expect(result).to.have.property('recent');
    expect(result.active).to.have.lengthOf(1);
    expect(result.active[0].team_id).to.equal(TEAM_ID);
  });
});
