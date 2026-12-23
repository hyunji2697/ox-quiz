const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false } });
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_, res) => res.json({ ok: true }));
const ADMIN_PIN = process.env.ADMIN_PIN || '2468';
const room = { code: makeCode(), phase: 'empty', index: -1, questions: [], participants: {}, answers: {}, history: [], revealed: false };
function makeCode() { return String(Math.floor(100000 + Math.random() * 900000)); }
function cleanName(s) { return String(s || '').trim().replace(/[<>]/g, '').slice(0, 18); }
function publicState() {
  const people = Object.values(room.participants).map(p => ({ id: p.id, name: p.name, score: p.score, connected: p.connected }));
  const q = room.questions[room.index];
  return { code: room.code, phase: room.phase, index: room.index, total: room.questions.length,
    question: q?.text || '', submitted: Object.keys(room.answers).length, participants: people,
    answer: room.phase === 'revealed' ? q?.answer : null,
    explanation: room.phase === 'revealed' ? (q?.explanation || '') : '', history: room.history };
}
function broadcast() { io.emit('state', publicState()); }
function hostError(pin) { return pin !== ADMIN_PIN ? '진행자 PIN이 올바르지 않습니다.' : null; }
io.on('connection', socket => {
  socket.emit('state', publicState());
  socket.on('join', ({ code, name }, cb = () => {}) => {
    name = cleanName(name);
    if (code !== room.code || room.phase === 'empty') return cb({ ok: false, error: '참가 코드가 올바르지 않거나 대기실이 아직 열리지 않았습니다.' });
    if (!name) return cb({ ok: false, error: '닉네임을 입력해 주세요.' });
    if (room.phase !== 'lobby') return cb({ ok: false, error: '퀴즈가 이미 시작되었습니다.' });
    if (Object.values(room.participants).some(p => p.name.toLowerCase() === name.toLowerCase())) return cb({ ok: false, error: '이미 사용 중인 닉네임입니다. 다른 이름을 입력해 주세요.' });
    if (Object.keys(room.participants).length >= 18) return cb({ ok: false, error: '참가 인원 18명이 모두 입장했습니다.' });
    room.participants[socket.id] = { id: socket.id, name, score: 0, connected: true };
    socket.data.player = true;
    cb({ ok: true, name }); broadcast();
  });
  socket.on('answer', (value, cb = () => {}) => {
    if (!room.participants[socket.id] || room.phase !== 'question' || !['O', 'X'].includes(value)) return cb({ ok: false, error: '현재 답변을 제출할 수 없습니다.' });
    if (Object.hasOwn(room.answers, socket.id)) return cb({ ok: false, error: '이미 제출했습니다.' });
    room.answers[socket.id] = value; cb({ ok: true }); broadcast();
  });
  socket.on('host', ({ pin, action, payload }, cb = () => {}) => {
    const err = hostError(pin); if (err) return cb({ ok: false, error: err });
    if (action === 'prepare') {
      const qs = Array.isArray(payload?.questions) ? payload.questions : [];
      if (qs.length !== 20 || qs.some(q => !q.text || !['O', 'X'].includes(q.answer))) return cb({ ok: false, error: '문제 20개와 각 정답(O/X)을 입력해 주세요.' });
      room.questions = qs.map(q => ({ text: String(q.text).trim(), answer: q.answer, explanation: String(q.explanation || '').trim() }));
      room.code = makeCode(); room.phase = 'lobby'; room.index = -1; room.answers = {}; room.history = []; room.participants = {};
    } else if (action === 'start' && room.phase === 'lobby') {
      if (!Object.keys(room.participants).length) return cb({ ok: false, error: '참가자가 입장한 뒤 시작해 주세요.' });
      room.phase = 'question'; room.index = 0; room.answers = {};
    } else if (action === 'close' && room.phase === 'question') room.phase = 'closed';
    else if (action === 'reveal' && ['question', 'closed'].includes(room.phase)) {
      room.phase = 'revealed'; const q = room.questions[room.index];
      for (const [id, p] of Object.entries(room.participants)) {
        const correct = room.answers[id] === q.answer; if (correct) p.score++;
        room.history.push({ question: room.index + 1, name: p.name, answer: room.answers[id] || '미제출', correct, score: p.score });
      }
    } else if (action === 'next' && room.phase === 'revealed') {
      if (room.index >= room.questions.length - 1) room.phase = 'finished';
      else { room.index++; room.answers = {}; room.phase = 'question'; }
    } else if (action === 'reset') {
      room.code = makeCode(); room.phase = 'empty'; room.index = -1; room.questions = []; room.answers = {}; room.history = []; room.participants = {};
    } else return cb({ ok: false, error: '현재 단계에서 실행할 수 없는 명령입니다.' });
    cb({ ok: true }); broadcast();
  });
  socket.on('disconnect', () => { if (room.participants[socket.id]) { room.participants[socket.id].connected = false; broadcast(); } });
});
const port = process.env.PORT || 3000;
server.listen(port, '0.0.0.0', () => console.log(`OX quiz listening on ${port}`));
