import { CHAPTERS, SUBJECTS } from '../src/questions/catalog.js';
import { createHistoricalSession, answerHistorical, finishHistorical, visitHistorical, trackHistorical, toggleHistoricalFlag, saveHistoricalSession, gradeHistorical } from '../src/content/session.js';
import { examAvailability, startExam, advanceExam, startSecondPaper, cancelExam, examReport, getExamConfig, resolveExamConfig, restoreExamWorkspace } from '../src/content/exam.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const names = Object.fromEntries(SUBJECTS.map(s => [s.id, s.title]));
const chapters = new Map(CHAPTERS.map(c => [c.id, c]));
const types = {single:'Single correct', multiple:'Multiple correct', numerical:'Numerical answer', bonus:'Official bonus'};
const answered = value => Array.isArray(value) ? value.length > 0 : value != null && String(value).trim() !== '';
const format = n => new Intl.NumberFormat('en-IN', {maximumFractionDigits:2}).format(n);
const duration = ms => `${Math.floor(Math.max(0, ms || 0) / 60000)}m ${Math.floor(Math.max(0, ms || 0) / 1000) % 60}s`;
const clock = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(s / 3600)).padStart(2,'0')}:${String(Math.floor(s / 60) % 60).padStart(2,'0')}:${String(s % 60).padStart(2,'0')}`; };
const date = ms => new Intl.DateTimeFormat('en-IN', {dateStyle:'medium',timeStyle:'short'}).format(ms);
const seed = () => globalThis.crypto?.getRandomValues ? globalThis.crypto.getRandomValues(new Uint32Array(1))[0] : Date.now() % 4294967296;
const option = (value,label,selected) => `<option value="${esc(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`;
let mountId = 0;

// Some accessibility trees omit MathML from an input's implicit label. Give
// the input its own text equivalent, keeping the native math for exploration.
const mathWords = new Map(Object.entries({
  '+':'plus', '−':'minus', '=':'equals', '≠':'not equal to', '±':'plus or minus',
  '×':'times', '⋅':'dot', '/':'slash', '→':'right arrow', '∘':'circle',
  '<':'less than', '>':'greater than', '≤':'less than or equal to', '∈':'belongs to',
  '∣':'vertical bar', '∥':'parallel', '∩':'intersection', '∪':'union', '⊂':'subset of',
  '∑':'sum', '∞':'infinity', 'π':'pi', '!':'factorial', '∗':'asterisk',
  '(':'open parenthesis', ')':'close parenthesis', '[':'open bracket', ']':'close bracket',
  '{':'open brace', '}':'close brace', ',':'comma', ':':'colon', '\u2061':'',
}));

function choiceText(node) {
  if (node.nodeType === 3) return node.textContent;
  if (node.nodeType !== 1 || node.getAttribute('aria-hidden') === 'true') return '';
  const tag = node.localName;
  if (tag === 'img') return node.alt;
  if (tag === 'annotation' || tag === 'annotation-xml' || tag === 'mspace') return '';
  if (tag === 'mi' || tag === 'mo') return mathWords.get(node.textContent) ?? node.textContent;
  // Preserve empty script bases (e.g. a preceding isotope mass number).
  const parts = [...node.childNodes].filter(child => child.nodeType === 1 || child.textContent.trim()).map(choiceText);
  const [base, second, third] = parts;
  switch (tag) {
    case 'mfrac': return `fraction ${base} over ${second} end fraction`;
    case 'msqrt': return `square root of ${parts.join(' ')} end root`;
    case 'msub': return `${base} subscript ${second} end subscript`;
    case 'msup':
      if (second === 'circle') return `${base} degrees`;
      return `${base} superscript ${second} end superscript`;
    case 'msubsup': return `${base} subscript ${second} end subscript superscript ${third} end superscript`;
    case 'mover': return second === '⃗' ? `vector ${base}` : second === '^' ? `${base} hat` : `${base} with ${second} above`;
    case 'mtable':
      if (node.getAttribute('columnalign') === 'right left') return parts.join('. ');
      return `matrix ${parts.map((row, i) => `row ${i + 1}, ${row}`).join('. ')} end matrix`;
    case 'mtr': return parts.join(node.parentElement.getAttribute('columnalign') === 'right left' ? ' ' : ', ');
    default: return parts.join(' ');
  }
}

function labelMathChoices(root) {
  for (const input of root.querySelectorAll('[data-pyq-choice]')) {
    const content = input.closest('.pyq-option').querySelector('.pyq-rich');
    if (!content.querySelector('math')) continue;
    const label = choiceText(content).replace(/\s+/g, ' ').trim();
    if (label) input.setAttribute('aria-label', input.value + ' ' + label);
  }
}


// WebKit does not put horizontally scrollable math in the tab order, and
// focusing the wrapper alone does not make its arrow keys scroll. Keep the
// native MathML tree intact and add a single stop only while content overflows.
function equationNavigation(root) {
  if (typeof ResizeObserver !== 'function') return null;
  function measure(wrapper) {
    const overflows = wrapper.clientWidth > 0 && wrapper.scrollWidth > wrapper.clientWidth + 1;
    if (overflows === wrapper.hasAttribute('tabindex')) return;
    if (overflows) {
      wrapper.tabIndex = 0;
      wrapper.setAttribute('role', 'group');
      wrapper.setAttribute('aria-label', 'Scrollable equation. Use left and right arrows.');
    } else {
      wrapper.removeAttribute('tabindex');
      wrapper.removeAttribute('role');
      wrapper.removeAttribute('aria-label');
    }
  }
  function navigate(event) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (!target.matches('.katex[tabindex="0"]')) return;
    event.preventDefault();
    const step = Math.max(32, Math.floor(target.clientWidth / 3));
    target.scrollLeft += event.key === 'ArrowRight' ? step : -step;
  }
  // The first observation measures each new question, then tracks zoom,
  // viewport changes and opening or closing a review disclosure.
  const observer = new ResizeObserver(entries => {
    for (const {target} of entries) if (root.contains(target)) measure(target);
  });
  const fontsChanged = () => root.querySelectorAll('.katex').forEach(measure);
  document.fonts?.addEventListener('loadingdone', fontsChanged);
  root.addEventListener('keydown', navigate);
  return {
    refresh() {
      observer.disconnect();
      root.querySelectorAll('.katex').forEach(wrapper => observer.observe(wrapper));
    },
    dispose() {
      observer.disconnect();
      document.fonts?.removeEventListener('loadingdone', fontsChanged);
      root.removeEventListener('keydown', navigate);
    },
  };
}

// These are section-wide instructions, never the number of correct choices
// for the question currently on screen.
export function partialRuleText(marking) {
  const rules = marking?.partialCreditRules ?? [];
  if (!rules.length) return 'No partial-credit rule is declared for this section.';
  return rules.map(rule => `+${format(rule.marks)} when exactly ${rule.totalCorrect} options are correct and you select only ${rule.selectedCorrect} of them`).join('; ') + '. Every selected option must be correct. A complete accepted answer earns full marks; otherwise the wrong-answer penalty applies. Blank responses earn 0.';
}

export function historicalSectionNavigation(questions,subject) {
  const groups=new Map(),mixed=new Set(questions.map(q=>q.paperId)).size>1;
  questions.forEach((q,index)=>{
    const key=`${q.paperId}:${q.section}`;
    if(q.subject===subject&&!groups.has(key))groups.set(key,{key,index,label:mixed?`${q.year} P${q.paper} · ${q.section}`:q.section});
  });
  return [...groups.values()];
}

/** Mount an independent, source-backed PYQ workspace. Cleanup flushes visible question time. */
export function mountPYQ(root, {registry, markup = {}, workspace, onChange, readOnly = false, filters = {}, backupRaw = null, memoryMode = false} = {}) {
  if (!root || !registry || !workspace || typeof onChange !== 'function') throw new TypeError('PYQ requires a container, registry, workspace and persistence callback.');
  const uid = `pyq-${++mountId}`;
  const equations = equationNavigation(root);
  let state = workspace, view = 'hub', displayIndex = state.active?.index || 0, reportId = null;
  let pending = null, pendingExam = null, examId = null, confirmCancel = false, confirmSubmit = false, reportFilter = 'all', page = 1, notice = '', disposed = false, committing = false;
  let clockAt = Date.now(), failure = false, visible = !document.hidden;
  const all = registry.filterQuestions(), papers = registry.listPapers();
  const years = [...new Set(all.map(q => q.year))].sort((a,b) => b-a);
  const filter = {year:filters.year || '', subject:filters.subject || 'all', chapter:filters.chapter || 'all', type:filters.type || 'all'};
  let setCount = '5', setTimed = false, setMinutes = '30';
  if (!SUBJECTS.some(s => s.id === filter.subject)) filter.subject = 'all';
  if (!chapters.has(filter.chapter)) filter.chapter = 'all';
  if (!Object.hasOwn(types, filter.type)) filter.type = 'all';
  if (!years.includes(Number(filter.year))) filter.year = '';

  function writeNotice(message) {
    notice = message;
    const node = root.querySelector('[data-pyq-notice]');
    if (node) { node.textContent = message; node.hidden = !message; }
  }
  function commit(next) {
    if (readOnly || disposed || committing) return false;
    let accepted = false;
    committing = true;
    try { accepted = onChange(next) !== false; }
    catch { accepted = false; }
    finally { committing = false; }
    if (!accepted) {
      failure = true;
      writeNotice('Your latest change could not be saved. It has not replaced your saved session. Try again after restoring browser storage.');
      return false;
    }
    state = next;
    if (failure) { failure = false; writeNotice('Saving is working again. Your latest change is saved.'); }
    return true;
  }
  // Every save re-derives the exam phase, so a submitted or expired paper starts the break at its own finish time.
  function storeSession(session) { return commit(advanceExam(saveHistoricalSession(state, session))); }
  const examPaperNumber = session => state.exam && session && state.exam.activeSessionId === session.id ? (state.exam.phase === 'paper1' ? 1 : 2) : null;
  const examTitle = exam => { try { const c = getExamConfig(exam.configId); return `JEE Advanced ${c.year} · Paper 1 + Paper 2`; } catch { return 'Two-paper exam'; } };
  const findExam = id => state.exam?.id === id ? state.exam : (state.exams ?? []).find(e => e.id === id);
  // Paper 1 of an exam still in progress stays sealed until Paper 2 ends, as on the exam day.
  const sealed = id => !!state.exam && (state.exam.activeSessionId === id || state.exam.papers.some(p => p?.id === id));
  const listedHistory = () => state.history.filter(s => !sealed(s.id));
  const examSession = id => (state.exams ?? []).flatMap(e => e.papers).concat(state.exam?.papers ?? []).find(p => p?.id === id);
  function afterCompletion(session, focusTarget = null) {
    if (!session.finishedAt) return;
    if (state.exam?.phase === 'break' && state.exam.papers[0]?.id === session.id) {
      if (['session','hub','instructions'].includes(view)) { view = 'break'; confirmSubmit = false; render(focusTarget); }
      return;
    }
    const done = (state.exams ?? []).find(e => e.papers.some(p => p?.id === session.id));
    if (done && ['session','break'].includes(view)) { examId = done.id; view = 'exam-report'; confirmSubmit = false; render(focusTarget); return; }
    if (view === 'session') { reportId = session.id; view = 'report'; confirmSubmit = false; render(focusTarget); }
    else if (view === 'hub' || view === 'instructions') render(focusTarget);
  }
  function flushTime() {
    const now = Date.now(), elapsed = view === 'session' && visible ? Math.min(60000, Math.max(0, now - clockAt)) : 0;
    clockAt = now;
    const active = state.active;
    if (readOnly || !active || active.finishedAt || committing || disposed) return true;
    try {
      let next = elapsed > 0 ? trackHistorical(active, elapsed, now) : active;
      if (!next.finishedAt && next.deadline != null && now >= next.deadline) next = finishHistorical(next, now);
      if (next === active) return true;
      if (!storeSession(next)) return false;
      afterCompletion(next);
      return true;
    } catch (error) { writeNotice(error.message || 'The session could not be updated.'); return false; }
  }
  function updateSession(fn, rerender = true, focusTarget = null) {
    if (readOnly || !flushTime() || !state.active || state.active.finishedAt) return false;
    try {
      const next = fn(state.active, Date.now());
      if (!storeSession(next)) return false;
      displayIndex = next.index;
      if (next.finishedAt) afterCompletion(next, 'h1'); else if (rerender) render(focusTarget);
      return true;
    } catch (error) { writeNotice(error.message || 'That response could not be saved.'); return false; }
  }
  function changeView(next) {
    flushTime();
    view = next; confirmSubmit = false; clockAt = Date.now(); render('h1');
  }
  function assetHTML(asset) {
    let url;
    try { url = new URL(/^https:\/\//.test(asset.url) ? asset.url : `../${asset.url}`, import.meta.url).href; }
    catch { return '<span class="pyq-asset-missing">Figure unavailable</span>'; }
    return `<span class="pyq-figure"><img src="${esc(url)}" alt="${esc(asset.alt)}" loading="lazy" decoding="async"><span class="pyq-figure-caption" aria-hidden="true">${esc(asset.alt)}</span></span>`;
  }
  function withFigures(html, question, used) {
    return html.replace(/\[(P?FIG_[A-Z0-9_]+)\]/g, (placeholder, id) => {
      const asset = question.assets.find(a => a.id === id);
      if (!asset) return `<span class="pyq-asset-missing">${esc(placeholder)} — figure unavailable</span>`;
      used.add(id); return assetHTML(asset);
    });
  }
  function questionHTML(q, {response = null, interactive = false, solution = false, solutionOnly = false} = {}) {
    const m = markup[q.id] || {}, used = new Set();
    const rendered = (html, fallback) => withFigures(typeof html === 'string' ? html : `<p>${esc(fallback)}</p>`, q, used);
    const stem = rendered(m.statement, q.stem);
    const lists = q.matchingLists ? `<div class="pyq-matching">${['left','right'].map((side,i) => `<section><h4>List ${i ? 'II' : 'I'}</h4><dl>${q.matchingLists[side].map((entry,index) => `<div><dt>${esc(entry.label)}</dt><dd>${rendered(m.matchingLists?.[side]?.[index]?.html, entry.text)}</dd></div>`).join('')}</dl></section>`).join('')}</div>` : '';
    const choices = q.options?.length ? `<div class="pyq-options" ${interactive ? `role="group" aria-label="${q.type === 'multiple' ? 'Select all correct options' : 'Choose one option'}"` : ''}>${q.options.map(o => {
      const selected = Array.isArray(response) ? response.includes(o.id) : response === o.id;
      const text = rendered(m.options?.[o.id], o.text);
      return interactive ? `<label class="pyq-option ${selected ? 'is-selected' : ''}"><input data-pyq-choice="${esc(o.id)}" type="${q.type === 'multiple' ? 'checkbox' : 'radio'}" name="${uid}-answer" value="${esc(o.id)}" ${selected ? 'checked' : ''} ${readOnly || q.type === 'bonus' ? 'disabled' : ''}><span class="pyq-choice-letter">${esc(o.id)}</span><span class="pyq-rich">${text}</span></label>` : `<div class="pyq-option"><b class="pyq-choice-letter">${esc(o.id)}</b><div class="pyq-rich">${text}</div></div>`;
    }).join('')}</div>` : '';
    const extra = q.assets.filter(a => a.role === 'statement' && !used.has(a.id)).map(assetHTML).join('');
    const numeric = interactive && q.type === 'numerical' ? `<div class="pyq-numeric"><label for="${uid}-numeric">Your numerical answer</label><input id="${uid}-numeric" data-pyq-numeric type="text" inputmode="decimal" autocomplete="off" spellcheck="false" maxlength="96" value="${esc(response ?? '')}" placeholder="Enter your answer" ${readOnly ? 'disabled' : ''}><small>Saved as you type. Leave the field empty to skip.</small></div>` : '';
    const reasoning = solution ? `<section class="pyq-solution"><h4>Worked solution</h4><p class="pyq-caption">Original Vedaris explanation · checked against the source answer</p><ol>${q.solution.map((step,i) => `<li class="pyq-rich">${rendered(m.solution?.[i],step)}</li>`).join('')}</ol>${q.assets.filter(a => a.role === 'solution' && !used.has(a.id)).map(assetHTML).join('')}</section>` : '';
    return solutionOnly ? reasoning : `<div class="pyq-stem pyq-rich">${stem}</div>${lists}${extra}${choices}${numeric}${reasoning}`;
  }
  function header(kicker, title, description, actions = '', summary = '') {
    const summaryId = uid + '-summary';
    return `<header class="pyq-heading"><div><span class="eyebrow">${esc(kicker)}</span><h1 tabindex="-1"${summary ? ` aria-describedby="${summaryId}"` : ''}>${esc(title)}</h1>${summary ? `<span hidden id="${summaryId}">${esc(summary)}</span>` : ''}<p>${esc(description)}</p></div>${actions ? `<div class="pyq-heading-actions">${actions}</div>` : ''}</header>`;
  }
  function button(action, label, {secondary = false, disabled = false, value = '', small = false, describedBy = null} = {}) {
    return `<button type="button" class="button ${secondary ? 'secondary' : ''} ${small ? 'small' : ''}" data-pyq-action="${action}" ${describedBy ? `aria-describedby="${esc(describedBy)}"` : ''} ${value ? `data-value="${esc(value)}"` : ''} ${disabled ? 'disabled' : ''}>${label}</button>`;
  }
  function marking(q) {
    if(q.type==='bonus')return `<span class="pyq-marking">Officially dropped · +${format(q.marking.correct)} awarded to everyone, including blank responses</span>`;
    return `<span class="pyq-marking">+${format(q.marking.correct)} correct · ${format(q.marking.incorrect)} incorrect · ${format(q.marking.unanswered)} blank${q.type === 'multiple' ? ' · Partial credit follows the original section rules' : ''}</span>`;
  }
  function sourceSection(q) {
    return registry.getPaper?.(q.paperId)?.sections.find(section => section.subject === q.subject && section.id === q.section);
  }
  function partialInstructions(rules) {
    const distinct = [...new Map(rules.filter(section => section.type === 'multiple').map(section => [JSON.stringify(section.marking), section])).values()];
    return distinct.map(section => `<div class="pyq-rule-note"><b>Multiple-correct sections · +${format(section.marking.correct)} full · ${format(section.marking.incorrect)} wrong · ${format(section.marking.unanswered)} blank</b><p>${esc(partialRuleText(section.marking))}</p></div>`).join('');
  }
  function coverageHTML() {
    const coverage = registry.coverageByYear?.() ?? [];
    if (!coverage.length) return '';
    return `<details class="pyq-card"><summary>Year-by-year coverage · Physics, Chemistry and Mathematics</summary><p class="pyq-caption">Counts are questions with worked explanations available for practice. A source link alone does not count. Zero means that subject has not been loaded for that year.</p><div class="pyq-table-scroll"><table><thead><tr><th>Year</th><th>Physics</th><th>Chemistry</th><th>Maths</th><th>Full mocks</th></tr></thead><tbody>${coverage.map(row=>`<tr><th>${row.year}</th><td>${row.physics}</td><td>${row.chemistry}</td><td>${row.mathematics}</td><td>${row.fullPapers}</td></tr>`).join('')}</tbody></table></div></details>`;
  }
  function selectedQuestions() { return registry.filterQuestions(filter); }
  function chapterOptions() {
    const offeredChapters = CHAPTERS.filter(c => (filter.subject === 'all' || c.subject === filter.subject) && all.some(q => q.chapters.includes(c.id)));
    return `${option('all','All loaded chapters',filter.chapter)}${offeredChapters.map(c => option(c.id,`${c.title}${filter.subject === 'all' ? ` · ${names[c.subject]}` : ''}`,filter.chapter)).join('')}`;
  }
  const matchText = selected => `${selected.length} ${selected.length===1?'match':'matches'}`;
  function selectionSummary(selected) {
    const count = Math.min(setCount === 'all' ? 500 : Number(setCount), selected.length);
    return `${count} actual ${count === 1 ? 'question' : 'questions'} · original marking rules`;
  }
  function resultsHTML(selected) {
    const pages = Math.max(1, Math.ceil(selected.length / 10));
    page = Math.min(page, pages);
    const visible = selected.slice((page-1)*10,page*10);
    return `<div class="pyq-set-options"><label>Questions<select data-pyq-set="count">${[['1','1 question'],['5','5 questions'],['10','10 questions'],['all',selected.length>500?'500 from matches':'All matches']].map(([v,l]) => option(v,l,setCount)).join('')}</select></label><label class="pyq-checkbox"><input type="checkbox" data-pyq-set="timed" ${setTimed ? 'checked' : ''}>Timed practice</label><label ${setTimed ? '' : 'hidden'}>Minutes<input data-pyq-set="minutes" type="number" min="1" max="720" value="${esc(setMinutes)}"></label></div>
      <div class="pyq-start-row">${button('prepare-set','Review set & start →',{disabled:readOnly || !selected.length})}<small>${selected.length ? selectionSummary(selected) : 'No loaded questions match these filters.'}</small></div>
      <div class="pyq-bank-list">${visible.length ? visible.map((q, i) => `<article><div><span class="pyq-caption" id="${uid}-source-${i}">${esc(q.year)} · Paper ${esc(q.paper)} · ${esc(names[q.subject])}</span><h3 id="${uid}-question-${i}">Question ${esc(q.questionNumber)} <span>${esc(types[q.type])}</span></h3><p>${q.chapters.map(c => esc(chapters.get(c)?.title || c)).join(' · ')}</p></div>${button('prepare-one','Practise ↗',{secondary:true,small:true,disabled:readOnly,value:q.id,describedBy:`${uid}-source-${i} ${uid}-question-${i}`})}</article>`).join('') : '<div class="pyq-empty"><h3>No questions in this selection.</h3><p>Try another chapter, subject or question type. Only questions loaded into this bank appear here.</p></div>'}</div>
      ${pages > 1 ? `<div class="pyq-pagination">${button('bank-prev','← Previous',{secondary:true,small:true,disabled:page === 1})}<span>Page ${page} of ${pages}</span>${button('bank-next','Next →',{secondary:true,small:true,disabled:page === pages})}</div>` : ''}`;
  }
  function hubHTML() {
    const selected = selectedQuestions(), complete = papers.filter(p => p.complete);
    const active = state.active;
    return `${header('AUTHENTIC EXAM QUESTIONS', 'The PYQ workspace.', 'Practise the questions that appeared in JEE Advanced, with source marking and worked explanations.')}
      <div class="pyq-coverage"><div><strong>${format(all.length)}</strong><span>playable questions</span></div><div><strong>${years.length}</strong><span>exam ${years.length === 1 ? 'year' : 'years'} in this bank</span></div><div><strong>${complete.length}</strong><span>complete ${complete.length === 1 ? 'paper' : 'papers'} ready</span></div><p>This playable bank covers ${years.length ? years.join(', ') : 'no years yet'}. The wider <a href="#archive">paper archive</a> contains source links; those links are not counted as playable questions.</p></div>
      ${coverageHTML()}${state.exam ? examResumeHTML() : active ? `<section class="pyq-resume"><div><span class="eyebrow">SAVED IN PROGRESS</span><h2>${active.mode === 'paper' ? 'Continue your paper.' : 'Continue your question set.'}</h2><p>${active.responses.filter(answered).length} of ${active.questionIds.length} answered${active.deadline ? ` · <span data-pyq-resume-clock>${clock(active.deadline - Date.now())}</span> remaining` : ' · Untimed'}.</p></div>${button('resume','Resume session →')}</section>` : ''}
      <div class="pyq-hub-grid"><section class="pyq-card"><div class="pyq-section-heading"><div><span class="eyebrow">CHAPTERWISE PRACTICE</span><h2>Build your next set</h2></div><span class="pyq-pill" id="${uid}-matches" role="status">${matchText(selected)}</span></div>
      <div class="pyq-filters"><label>Exam year<select aria-describedby="${uid}-matches" data-pyq-filter="year">${option('','All loaded years',filter.year)}${years.map(y => option(y,y,filter.year)).join('')}</select></label><label>Subject<select aria-describedby="${uid}-matches" data-pyq-filter="subject">${option('all','All subjects',filter.subject)}${SUBJECTS.map(s => option(s.id,s.title,filter.subject)).join('')}</select></label><label>Chapter<select aria-describedby="${uid}-matches" data-pyq-filter="chapter">${chapterOptions()}</select></label><label>Question type<select aria-describedby="${uid}-matches" data-pyq-filter="type">${option('all','All types',filter.type)}${Object.entries(types).filter(([t]) => all.some(q => q.type === t)).map(([t,label]) => option(t,label,filter.type)).join('')}</select></label></div>
      <div data-pyq-results>${resultsHTML(selected)}</div></section>
      <aside class="pyq-hub-aside">${examCardHTML()}<section class="pyq-paper-card"><span class="eyebrow">FULL HISTORICAL MOCKS</span><h2>The whole paper.<br>The original challenge.</h2><p>Complete papers keep their original question order, section rules and duration.</p>${papers.length ? papers.map((p, i) => `<article class="pyq-paper-entry"><div><h3 id="${uid}-paper-${i}">${esc(p.year)} · Paper ${esc(p.paper)}</h3><span>${p.complete ? `${p.expectedQuestionCount} questions · ${p.maxMarks} marks · ${p.durationMinutes} minutes` : `${p.loadedQuestionCount} questions loaded · incomplete paper`}</span></div>${p.complete ? button('prepare-paper','Read instructions →',{value:p.paperId,disabled:readOnly,describedBy:`${uid}-paper-${i}`}) : `<p class="pyq-caption">${esc(p.reasons.join(' '))}</p>`}</article>`).join('') : '<p>No complete historical mock is loaded yet.</p>'}</section>
      <section class="pyq-card pyq-history"><span class="eyebrow">YOUR LOCAL TEST HISTORY</span><h2>Return to a report</h2><p class="pyq-caption">Latest 20 completed PYQ sessions on this browser.</p>${(state.exams ?? []).map(e => {let r;try {r=examReport(e,registry);}catch{return '';}return `<button type="button" data-pyq-action="exam-history" data-value="${esc(e.id)}"><span><b>${esc(examTitle(e))}</b><small>${esc(date(e.finishedAt))} · ${e.phase === 'complete' ? 'both papers' : 'ended early'}</small></span><strong>${format(r.combined.score)}<small> / ${format(r.combined.maxScore)}</small></strong></button>`;}).join('')}${listedHistory().length ? listedHistory().map(s => {let r;try {r=gradeHistorical(s,registry);}catch{return '';}return `<button type="button" data-pyq-action="history" data-value="${esc(s.id)}"><span><b>${s.mode === 'paper' ? 'Full paper' : 'PYQ practice'}</b><small>${esc(date(s.finishedAt))} · ${s.questionIds.length} questions</small></span><strong>${format(r.score)}<small> / ${format(r.maxScore)}</small></strong></button>`;}).join('') : '<p class="pyq-empty-copy">Finish a paper or chapter set to keep its score and solutions here.</p>'}</section><section class="pyq-card"><h3>Your PYQ backup</h3><p class="pyq-caption">Export your active attempt and last 20 reports before switching devices or clearing browser data.</p><div class="pyq-start-row">${button('export','Export backup ↓',{secondary:true,small:true})}<label class="button secondary small">Restore backup ↑<input data-pyq-import class="pyq-file-input" type="file" accept="application/json,.json" ${readOnly?'disabled':''}></label></div></section></aside></div>`;
  }
  function examCardHTML() {
    let rows;
    try { rows = examAvailability(registry); } catch { rows = []; }
    if (!rows.length) return '';
    return `<section class="pyq-card pyq-exam-days"><span class="eyebrow">TWO-PAPER EXAM DAYS</span><h2>Paper 1, the break, then Paper 2.</h2><p class="pyq-caption">Each year follows its own official schedule from that year's JIC report. The break never uses either paper's time. Years without a recorded schedule stay unavailable.</p>${rows.map((row, i) => row.available
      ? `<article class="pyq-paper-entry pyq-exam-day"><div><h3 id="${uid}-exam-${i}">${esc(row.config.year)} · both papers</h3><span>${row.papers.map(p => `${p.expectedQuestionCount} Q / ${p.durationMinutes} min`).join(' + ')} · ${row.maxMarks} marks · ${row.breakMinutes}-minute scheduled break</span></div>${button('prepare-exam','Read exam instructions →',{value:row.config.id,describedBy:`${uid}-exam-${i}`,disabled:readOnly||!!state.exam||!!state.active,secondary:true,small:true})}</article>`
      : `<article class="pyq-paper-entry pyq-exam-day is-unavailable"><div><h3>${row.year} · unavailable</h3><p class="pyq-caption">${esc(row.reason)}</p></div></article>`).join('')}${state.active && !state.exam ? '<p class="pyq-caption">Finish or resume your unfinished attempt before starting an exam.</p>' : ''}</section>`;
  }
  function examResumeHTML() {
    const e = state.exam, label = e.phase === 'break' ? 'You are on the inter-paper break.' : `Continue Paper ${e.phase === 'paper1' ? 1 : 2}.`;
    const detail = e.phase === 'break' ? 'Paper 1 is submitted. Paper 2’s timer starts only when you begin it.' : `${state.active?.responses.filter(answered).length ?? 0} of ${state.active?.questionIds.length ?? 0} answered · <span data-pyq-resume-clock>${state.active?.deadline ? clock(state.active.deadline - Date.now()) : ''}</span> remaining in this paper`;
    return `<section class="pyq-resume"><div><span class="eyebrow">TWO-PAPER EXAM IN PROGRESS · ${esc(examTitle(e))}</span><h2>${label}</h2><p>${detail}.</p></div>${button('resume-exam', e.phase === 'break' ? 'Return to the break →' : 'Resume paper →')}</section>`;
  }
  function sectionTable(sections) {
    return `<div class="pyq-table-scroll"><table><thead><tr><th>Subject / section</th><th>Questions</th><th>Full</th><th>Wrong</th><th>Blank</th></tr></thead><tbody>${sections.map(s => `<tr><th>${esc(names[s.subject])}<small>${esc(s.title)} · ${esc(types[s.type] || s.type)}</small></th><td>${s.questionIds.length}</td><td>+${format(s.marking.correct)}</td><td>${format(s.marking.incorrect)}</td><td>${format(s.marking.unanswered)}</td></tr>`).join('')}</tbody></table></div>${partialInstructions(sections)}`;
  }
  function examIntroHTML() {
    const resolved = resolveExamConfig(getExamConfig(pendingExam), registry), c = resolved.config, slots = c.schedule.papers;
    return `${header('BEFORE YOU BEGIN · TWO-PAPER EXAM',`JEE Advanced ${c.year} · Paper 1 + Paper 2`,'Both complete source-backed papers, each with its own duration, instructions and marking, separated by the scheduled break.',button('hub','← Back to bank',{secondary:true}))}<section class="pyq-card pyq-instructions"><div class="pyq-summary-grid"><div><strong>2 × ${resolved.papers[0].durationMinutes} min</strong><span>each paper keeps its own clock</span></div><div><strong>${resolved.breakMinutes} min</strong><span>scheduled break · not paper time</span></div><div><strong>${format(resolved.maxMarks)}</strong><span>combined maximum marks</span></div></div>
      <div class="pyq-instruction-copy"><h2>How this exam day works</h2><ul><li>Official ${c.year} schedule (${esc(c.schedule.date)}, ${esc(c.schedule.timeZone)}): Paper 1 ${esc(slots[0].start)}–${esc(slots[0].end)}, Paper 2 ${esc(slots[1].start)}–${esc(slots[1].end)}. The ${resolved.breakMinutes}-minute gap is derived from those times.</li><li>Paper 1’s ${resolved.papers[0].durationMinutes} minutes start when you begin. It ends when you submit it or its deadline passes, even if this tab is closed.</li><li>The break starts exactly when Paper 1 ends. It is shown as a countdown to the scheduled Paper 2 start. You may begin Paper 2 earlier or later; its full ${resolved.papers[1].durationMinutes} minutes start only when you begin it.</li><li>Reloading or closing the tab never adds time to a paper and never charges the break to one.</li><li>Answers, solutions and scores for both papers appear after Paper 2. The report separates each paper’s marks from the combined total.</li><li>You can end the exam early; the paper on screen is then submitted and any paper not started is reported as not attempted.</li></ul></div>
      ${resolved.papers.map((p,i) => `<h3>Paper ${i+1} · ${p.expectedQuestionCount} questions · ${format(p.maxMarks)} marks · ${p.durationMinutes} minutes</h3>${sectionTable(p.sections)}`).join('')}
      <p class="pyq-caption">Schedule source: <a href="${esc(c.source.url)}#page=${c.source.page}" target="_blank" rel="noopener noreferrer">${esc(c.source.title)}, PDF page ${c.source.page} ↗</a> · ${esc(c.source.method)} · ${esc(c.review.reviewer)}, ${esc(c.review.reviewedAt)}.</p>
      ${state.active || state.exam ? '<div class="pyq-replace"><h3>Another attempt is in progress.</h3><p>Finish, resume or end it before starting this exam.</p></div>' : ''}
      <div class="pyq-start-row">${button('start-exam','Begin Paper 1 →',{disabled:readOnly || !!state.active || !!state.exam})}<small>${readOnly ? 'This tab is in read-only mode.' : 'No rank or percentile is estimated.'}</small></div></section>`;
  }
  function breakHTML() {
    const e = state.exam;
    if (!e || e.phase !== 'break') { view = 'hub'; return hubHTML(); }
    const resolved = resolveExamConfig(getExamConfig(e.configId), registry), p2 = resolved.papers[1];
    const scheduledEnd = e.breakStartedAt + resolved.breakMinutes * 60000;
    return `${header('TWO-PAPER EXAM · INTER-PAPER BREAK', examTitle(e), 'Paper 1 is submitted. Neither paper’s clock is running.', button('hub','← Bank & history',{secondary:true}))}<section class="pyq-card pyq-instructions pyq-break" aria-labelledby="${uid}-break"><div class="pyq-summary-grid"><div><strong data-pyq-break-elapsed>${clock(Date.now() - e.breakStartedAt)}</strong><span>break so far</span></div><div><strong data-pyq-break-remaining>${Date.now() < scheduledEnd ? clock(scheduledEnd - Date.now()) : 'Now'}</strong><span>until the scheduled Paper 2 start (${resolved.breakMinutes}-minute break)</span></div><div><strong>${p2.durationMinutes} min</strong><span>Paper 2 time · starts when you begin</span></div></div>
      <div class="pyq-instruction-copy"><h2 id="${uid}-break">Take your break.</h2><ul><li>Paper 1 ended at ${esc(date(e.breakStartedAt))}. Its answers are locked.</li><li>Paper 2 has ${p2.expectedQuestionCount} questions and ${format(p2.maxMarks)} marks. Its instructions and section rules are below${p2.sections.some(s => s.type === 'multiple') ? '; check them, because they can differ from Paper 1' : ''}.</li><li>Results for both papers appear after Paper 2.</li></ul></div>
      <h3>Paper 2 · section marking</h3>${sectionTable(p2.sections)}
      ${confirmCancel ? cancelHTML() : ''}<div class="pyq-start-row">${button('start-paper2','Begin Paper 2 →',{disabled:readOnly})}${button('ask-cancel-exam','End exam without Paper 2',{secondary:true,disabled:readOnly})}</div></section>`;
  }
  function cancelHTML() {
    return `<section class="pyq-submit-confirm" role="region" aria-label="Confirm ending the exam"><div><h2>End this exam now?</h2><p>${state.active ? 'The paper on screen is submitted with its saved responses. ' : ''}Any paper not started is reported as not attempted, and the combined total covers only completed papers.</p></div><div>${button('cancel-exam','End exam',{disabled:readOnly})}${button('keep-exam','Keep going',{secondary:true})}</div></section>`;
  }
  function examReportHTML() {
    const e = findExam(examId);
    if (!e || !['complete','cancelled'].includes(e.phase)) { view = 'hub'; return hubHTML(); }
    const r = examReport(e, registry);
    return `${header('YOUR TWO-PAPER EXAM', examTitle(e), `${date(e.finishedAt)} · ${r.complete ? 'both papers completed' : 'ended early'}`, button('hub','← Bank & history',{secondary:true}))}<section class="pyq-result-hero"><div><span class="eyebrow">COMBINED MARKS${r.complete ? '' : ' · COMPLETED PAPERS ONLY'}</span><strong>${format(r.combined.score)}<small> / ${format(r.combined.maxScore)}</small></strong><p>${r.papers.map(p => `Paper ${p.index+1}: ${p.report ? `${format(p.report.score)} / ${format(p.report.maxScore)}` : 'not attempted'}`).join(' · ')}${r.complete ? '' : ` · The full exam carries ${format(r.combined.fullMaxScore)} marks.`}</p></div><div><p>Break taken: ${r.breakMs !== null ? duration(r.breakMs) : e.breakStartedAt !== null ? 'the exam ended during the break' : 'none (ended during Paper 1)'} · scheduled ${duration(r.scheduledBreakMs)}. The break was never counted as paper time.</p></div></section>
      <div class="pyq-report-subjects pyq-exam-papers">${r.papers.map(p => `<section class="pyq-card"><h3>Paper ${p.index+1}</h3><strong>${p.report ? format(p.report.score) : '—'}<small> / ${format(p.maxScore)}</small></strong><p>${p.report ? `${p.report.correct} correct · ${p.report.partial} partial · ${p.report.incorrect} incorrect · ${p.report.skipped} skipped` : 'Not attempted'}</p>${p.session ? button('exam-paper-report','Review Paper '+(p.index+1)+' solutions →',{value:p.session.id,secondary:true,small:true}) : ''}</section>`).join('')}</div>
      <section class="pyq-card"><h2>Subjects by paper</h2><div class="pyq-table-scroll"><table><thead><tr><th>Subject</th>${r.papers.map(p => `<th>Paper ${p.index+1}</th>`).join('')}<th>Combined</th></tr></thead><tbody>${r.subjects.map(s => `<tr><th>${esc(names[s.subject])}</th>${s.byPaper.map(b => `<td>${b ? `${format(b.score)} / ${format(b.maxScore)}` : '—'}</td>`).join('')}<td><b>${format(s.score)} / ${format(s.maxScore)}</b></td></tr>`).join('')}</tbody></table></div><p class="pyq-caption">Each paper is graded with its own reviewed section rules. No rank or percentile is inferred.</p></section>`;
  }
  function instructionsHTML() {
    const chosen = pending.questionIds.map(id => registry.getQuestion(id));
    const subjectGroups = SUBJECTS.map(s => ({...s,questions:chosen.filter(q => q.subject === s.id)})).filter(s => s.questions.length);
    const total = chosen.reduce((sum,q) => sum+q.marking.correct,0);
    const paper = pending.paperId ? registry.getFullPaper(pending.paperId) : null;
    const rules = paper ? paper.sections : [...new Map(chosen.map(q => [`${q.paperId}:${q.subject}:${q.section}:${q.type}`,{subject:q.subject,id:q.section,title:`${q.year} · Paper ${q.paper} · ${q.section}`,type:q.type,questionIds:chosen.filter(other => other.paperId===q.paperId && other.subject===q.subject && other.section===q.section && other.type===q.type).map(other=>other.id),marking:q.type==='bonus'?q.marking:(sourceSection(q)?.marking ?? q.marking)}])).values()];
    return `${header('BEFORE YOU BEGIN',paper ? `${paper.year} · JEE Advanced Paper ${paper.paper}` : 'Your historical question set',paper ? 'A complete source-backed paper, with the original duration and marking.' : 'A selection of actual exam questions, with their source marking.',button('hub','← Back to bank',{secondary:true}))}<section class="pyq-card pyq-instructions"><div class="pyq-summary-grid"><div><strong>${chosen.length}</strong><span>questions</span></div><div><strong>${format(total)}</strong><span>maximum marks</span></div><div><strong>${pending.timed ? `${pending.minutes} min` : 'Untimed'}</strong><span>${pending.timed ? 'Wall-clock timer' : 'Self-paced practice'}</span></div></div><div class="pyq-instruction-copy"><h2>Make this an honest attempt.</h2><ul><li>Answers and worked explanations appear after you submit.</li><li>You can move between subjects, flag questions and change responses before submitting.</li><li>Every response is saved to this browser. Keep this device and browser for resuming.</li>${pending.timed ? '<li>The timer continues if you leave this screen or close the tab. The paper is submitted when the deadline is reached.</li>' : '<li>This set has no time limit. Your active question time is recorded while the question screen is visible.</li>'}<li>Multiple-correct questions can carry partial credit. Selecting a wrong option may incur negative marks. Read the displayed section rule.</li></ul></div><div class="pyq-subject-summary">${subjectGroups.map(s => `<span><b>${esc(s.title)}</b>${s.questions.length} questions · ${format(s.questions.reduce((n,q)=>n+q.marking.correct,0))} marks</span>`).join('')}</div>${chosen.some(q=>q.type==='bonus')?`<div class="pyq-rule-note"><b>Official final-key adjustment</b><p>${chosen.filter(q=>q.type==='bonus').map(q=>`${q.year} Paper ${q.paper} ${names[q.subject]} Q${q.questionNumber}: +${format(q.marking.correct)}`).join('; ')}. These officially dropped questions award the stated marks to everyone, including when unanswered, and are excluded from accuracy.</p></div>`:''}<h3>Section marking</h3><div class="pyq-table-scroll"><table><thead><tr><th>Subject / section</th><th>Questions</th><th>Full</th><th>Wrong</th><th>Blank</th></tr></thead><tbody>${rules.map(s => `<tr><th>${esc(names[s.subject])}<small>${esc(s.title)} · ${esc(types[s.type] || s.type)}</small></th><td>${s.questionIds.length}</td><td>+${format(s.marking.correct)}</td><td>${format(s.marking.incorrect)}</td><td>${format(s.marking.unanswered)}</td></tr>`).join('')}</tbody></table></div>${partialInstructions(rules)}${state.exam ? '<div class="pyq-replace"><h3>A two-paper exam is in progress.</h3><p>Continue it from the bank, or end it, before starting another attempt.</p></div>' : state.active ? `<div class="pyq-replace"><h3>An unfinished session is saved.</h3><p>Starting this set replaces its ${state.active.questionIds.length} questions and saved responses. To keep that attempt, return to the bank and resume it.</p><label class="pyq-checkbox"><input type="checkbox" data-pyq-replace>Replace the unfinished session</label></div>` : ''}<div class="pyq-start-row">${button('start',paper ? 'Begin full paper →' : 'Begin PYQ practice →',{disabled:readOnly || !!state.active || !!state.exam})}<small>${readOnly ? 'This tab is in read-only mode.' : 'No rank or percentile is estimated.'}</small></div></section>`;
  }
  function paletteHTML(session) {
    return `<div class="pyq-palette">${session.questionIds.map((id,index) => {
      const q = registry.getQuestion(id), done = answered(session.responses[index]), flag = session.flags[index], visit = session.visited[index];
      return `<button type="button" data-pyq-action="question" data-value="${index}" class="${done ? 'is-answered' : visit ? 'is-visited' : ''} ${flag ? 'is-flagged' : ''} ${index===displayIndex ? 'is-current' : ''}" aria-label="${esc(`Question ${index+1}: ${names[q.subject]} Q${q.questionNumber}, ${done ? 'answered' : visit ? 'visited, unanswered' : 'not visited'}${flag ? ', flagged for review' : ''}`)}" ${index===displayIndex ? 'aria-current="true"' : ''}>${index+1}${flag ? '<span aria-hidden="true">★</span>' : ''}</button>`;
    }).join('')}</div>`;
  }
  function submissionText(session) {
    const count = session.responses.filter(answered).length;
    const flags = session.flags.filter(Boolean).length;
    const paper = examPaperNumber(session);
    const effect = paper === 1 ? 'Submitting ends Paper 1 and starts the inter-paper break. Paper 2’s clock starts only when you begin it.'
      : paper === 2 ? 'Submitting ends Paper 2 and shows the per-paper and combined report.'
      : 'Submission ends the attempt and reveals answers.';
    return `${count} answered · ${session.responses.length - count} unanswered · ${flags} flagged. ${effect}`;
  }
  function sessionHTML() {
    const s = state.active;
    if (!s) { view='hub'; return hubHTML(); }
    displayIndex = Math.max(0,Math.min(displayIndex,s.questionIds.length-1));
    const q = registry.getQuestion(s.questionIds[displayIndex]);
    const groups = SUBJECTS.map(subject => ({...subject,index:s.questionIds.findIndex(id=>registry.getQuestion(id).subject===subject.id)})).filter(subject=>subject.index>=0);
    const sections = historicalSectionNavigation(s.questionIds.map(id=>registry.getQuestion(id)),q.subject);
    const examPaper = examPaperNumber(s);
    return `${header(examPaper ? `TWO-PAPER EXAM · PAPER ${examPaper} OF 2 · IN PROGRESS` : 'ACTUAL JEE ADVANCED · IN PROGRESS', s.mode==='paper' ? `${q.year} · Paper ${q.paper}` : 'Your PYQ practice',`${s.questionIds.length} source questions · responses saved on this browser${examPaper ? ` · this paper’s own ${s.minutes}-minute clock` : ''}`,button('hub','← Bank & history',{secondary:true}))}${confirmCancel && examPaper ? cancelHTML() : ''}<div class="pyq-exam-toolbar"><nav aria-label="Jump to subject">${groups.map(subject=>`<button type="button" data-pyq-action="question" data-value="${subject.index}" class="${subject.id===q.subject?'active':''}" ${subject.id===q.subject?'aria-current="true"':''}>${esc(subject.title)}</button>`).join('')}</nav><div class="pyq-time"><span>${s.deadline ? 'TIME REMAINING' : 'ACTIVE TIME'}</span><strong data-pyq-clock>${s.deadline ? clock(s.deadline-Date.now()) : duration(s.timeSpentMs.reduce((sum,n)=>sum+(n||0),0))}</strong></div></div>${confirmSubmit ? `<section class="pyq-submit-confirm" role="region" aria-label="Confirm submission"><div><h2>Submit this attempt?</h2><p id="${uid}-submission">${submissionText(s)}</p></div><div>${button('finish','Submit & see report',{disabled:readOnly,describedBy:`${uid}-submission`})}${button('cancel-submit','Keep working',{secondary:true})}</div></section>` : ''}<div class="pyq-exam-grid"><section class="pyq-card pyq-question"><div class="pyq-question-meta" role="heading" aria-level="2" tabindex="-1" aria-describedby="${uid}-marking"><span class="pyq-pill">${esc(names[q.subject])} · Q${esc(q.questionNumber)}</span><span>${displayIndex+1} / ${s.questionIds.length}</span></div><div class="pyq-section-jumps" aria-label="Jump to section">${sections.map(section=>`<button type="button" data-pyq-action="question" data-value="${section.index}" class="${section.key===`${q.paperId}:${q.section}`?'active':''}">${esc(section.label)}</button>`).join('')}</div><div class="pyq-question-caption" id="${uid}-marking"><span>${esc(types[q.type])}${q.matchingLists ? ' · Matching lists' : ''}</span>${marking(q)}</div>${q.type==='multiple' ? `<details class="pyq-rule-note"><summary>Section partial-credit rules</summary><p>${esc(partialRuleText(sourceSection(q)?.marking))}</p></details>` : ''}${questionHTML(q,{response:s.responses[displayIndex],interactive:true})}<p class="pyq-caption">Source: ${q.year}, Paper ${q.paper}, ${esc(names[q.subject])} Q${esc(q.questionNumber)} · PDF page ${q.source.page}</p><div class="pyq-question-actions">${button('previous','← Previous',{secondary:true,disabled:displayIndex===0})}${button('next',displayIndex===s.questionIds.length-1?'Last question':readOnly?'Next →':'Save & next →',{disabled:displayIndex===s.questionIds.length-1})}${button('flag',s.flags[displayIndex]?'★ Unflag':'☆ Flag for review',{secondary:true,disabled:readOnly})}${button('clear','Clear response',{secondary:true,disabled:readOnly || !answered(s.responses[displayIndex])})}</div></section><aside class="pyq-card pyq-exam-aside"><div class="pyq-section-heading"><h2>Your paper</h2><span data-pyq-answered>${s.responses.filter(answered).length} answered</span></div>${paletteHTML(s)}<div class="pyq-palette-key"><span><i class="answered"></i>Answered</span><span><i class="visited"></i>Visited</span><span><i></i>Not visited</span><span>★ Flagged</span></div>${button('submit',examPaper ? `Submit Paper ${examPaper} →` : 'Submit attempt →',{disabled:readOnly})}${examPaper ? button('ask-cancel-exam','End exam early',{secondary:true,small:true,disabled:readOnly}) : ''}<p class="pyq-caption">${readOnly?'Browsing only in this tab. Responses cannot be changed.':'Your responses are saved automatically. Leaving this screen preserves the attempt.'}</p></aside></div>`;
  }
  function reportHTML() {
    const session = sealed(reportId) ? null : state.history.find(s=>s.id===reportId) ?? examSession(reportId);
    if (!session) { view='hub'; return hubHTML(); }
    const report = gradeHistorical(session,registry);
    const rows = report.rows.map((r,i)=>({...r,index:i,item:r.item || r.question || registry.getQuestion(r.questionId || session.questionIds[i]),response:r.response ?? session.responses[i],flagged:r.flagged ?? session.flags[i],timeSpentMs:r.timeSpentMs ?? session.timeSpentMs[i]}));
    const attempted = rows.filter(r=>r.status!=='skipped' && r.status!=='bonus').length, correct=rows.filter(r=>r.status==='correct').length;
    const counts=Object.fromEntries(['correct','partial','incorrect','skipped','bonus'].map(status=>[status,rows.filter(r=>r.status===status).length]));
    const visible=rows.filter(r=>reportFilter==='all'||(reportFilter==='flagged'?r.flagged:r.status===reportFilter));
    const missed=rows.filter(r=>!['correct','bonus'].includes(r.status));
    const activeTime=session.timeSpentMs.reduce((sum,n)=>sum+(n||0),0);
    const title=session.mode==='paper' ? `${rows[0]?.item.year} · Paper ${rows[0]?.item.paper}` : 'Historical practice report';
    const totals = SUBJECTS.flatMap(subject => {
      const group = rows.filter(row => row.item.subject === subject.id);
      if (!group.length) return [];
      return [{
        title: subject.title,
        score: format(group.reduce((sum, row) => sum + row.score, 0)),
        max: format(group.reduce((sum, row) => sum + row.maxScore, 0)),
        correct: group.filter(row => row.status === 'correct').length,
        answered: group.filter(row => !['skipped', 'bonus'].includes(row.status)).length,
        count: group.length,
      }];
    });
    const summary = [`Marks earned ${format(report.score)} out of ${format(report.maxScore)}.`,
      ...totals.map(t => `${t.title} ${t.score} out of ${t.max}.`)].join(' ');
    const subjectCards = totals.map(t => `<section class="pyq-card"><h3>${esc(t.title)}</h3><strong>${t.score}<small> / ${t.max}</small></strong><p>${t.correct} correct · ${t.answered} answered · ${t.count} total</p></section>`).join('');
    return `${header('YOUR COMPLETED PYQ ATTEMPT',title,`${date(session.finishedAt)} · actual exam questions`,button('hub','← Bank & history',{secondary:true}),summary)}<section class="pyq-result-hero"><div><span class="eyebrow">MARKS EARNED</span><strong>${format(report.score)}<small> / ${format(report.maxScore)}</small></strong><p>${counts.correct} correct · ${counts.partial} partial · ${counts.incorrect} incorrect · ${counts.skipped} skipped${counts.bonus ? ` · ${counts.bonus} official bonus` : ''}</p></div><div>${button('retry','Retry exact missed questions →',{disabled:readOnly||!missed.length})}<p>${missed.length} questions to revisit · no generated replacements</p></div></section><div class="pyq-report-metrics"><article><span>Attempt accuracy</span><strong>${attempted ? `${format(correct/attempted*100)}%` : '—'}</strong><small>${correct} fully correct / ${attempted} attempted</small></article><article><span>Active question time</span><strong>${duration(activeTime)}</strong><small>Visible question screen</small></article><article><span>Elapsed time</span><strong>${duration(session.finishedAt-session.startedAt)}</strong><small>Includes time away</small></article><article><span>Negative marks</span><strong>${format(rows.reduce((sum,r)=>sum+Math.max(0,-r.score),0))}</strong><small>From this attempt</small></article></div><div class="pyq-report-subjects">${subjectCards}</div><section class="pyq-card"><div class="pyq-section-heading"><div><span class="eyebrow">UNDERSTAND EVERY ATTEMPT</span><h2>Question review & solutions</h2></div></div><div class="pyq-report-filters" role="group" aria-label="Filter review questions">${[['all','All',rows.length],['incorrect','Incorrect',counts.incorrect],['partial','Partial',counts.partial],['skipped','Skipped',counts.skipped],['correct','Correct',counts.correct],['flagged','Flagged',rows.filter(r=>r.flagged).length]].map(([key,label,count])=>`<button type="button" data-pyq-action="report-filter" data-value="${key}" class="${reportFilter===key?'active':''}" aria-pressed="${reportFilter===key}">${label} <b>${count}</b></button>`).join('')}</div><div class="pyq-review-list">${visible.length ? visible.map(r=>{const q=r.item;const key=q.type==='bonus'?'Official bonus awarded to all':q.acceptedOptionSets?.length?q.acceptedOptionSets.map(set=>set.join(', ')).join(' OR '):q.acceptedValues?.length?q.acceptedValues.join(' or '):q.acceptedRanges?.length?q.acceptedRanges.map(range=>`${range[0]} to ${range[1]}`).join(' OR '):q.acceptedRange?`${q.answer} (accepted ${q.acceptedRange[0]} to ${q.acceptedRange[1]})`:Array.isArray(q.answer)?q.answer.join(', '):q.answer;const response=answered(r.response)?Array.isArray(r.response)?r.response.join(', '):r.response:'Unanswered';return `<details class="pyq-review"><summary><span class="pyq-result-status ${esc(r.status)}">${esc(r.status)}</span><span><b>${esc(names[q.subject])} · Q${esc(q.questionNumber)}</b><small>${q.chapters.map(c=>esc(chapters.get(c)?.title||c)).join(' · ')}</small></span><strong>${format(r.score)} / ${format(r.maxScore)}<small>${duration(r.timeSpentMs)}</small></strong></summary><div class="pyq-review-body">${questionHTML(q)}<div class="pyq-review-answer"><p>Your answer<strong>${esc(response)}</strong></p><p>Accepted answer<strong>${esc(key)}</strong></p></div>${questionHTML(q,{solution:true,solutionOnly:true})}<p class="pyq-source-link"><a href="${esc(q.source.url)}#page=${q.source.page}" target="_blank" rel="noopener noreferrer">Original paper · PDF page ${q.source.page} ↗</a> · Solution: Vedaris original explanation</p></div></details>`;}).join('') : '<div class="pyq-empty"><h3>No questions in this filter.</h3><p>Choose another result category above.</p></div>'}</div></section><p class="pyq-caption pyq-report-footnote">This report covers this attempt only. Retries use the exact source questions and create a separate report. No rank, percentile or mastery score is inferred.</p>`;
  }
  // Replacing the workspace discards browser focus. Only user-driven transitions
  // request a destination. Timer ticks and reader updates should not steal focus.
  function render(focusTarget = null) {
    if (disposed) return;
    const body = view==='instructions' && pending ? instructionsHTML() : view==='exam-intro' && pendingExam ? examIntroHTML() : view==='break' ? breakHTML() : view==='exam-report' ? examReportHTML() : view==='session' ? sessionHTML() : view==='report' ? reportHTML() : hubHTML();
    root.innerHTML = `<div class="pyq-page">${memoryMode?'<div class="pyq-readonly" role="status">Memory-only practice: this browser cannot save your work. Export a PYQ backup before closing or reloading this tab.</div>':''}${readOnly?'<div class="pyq-readonly" role="status">Read-only tab: browse questions and saved reports here. Use the active tab to save responses or start an attempt.</div>':''}<div class="pyq-notice" data-pyq-notice tabindex="-1" role="status" ${notice?'':'hidden'}>${esc(notice)}</div>${body}</div>`;
    if (view === 'session') labelMathChoices(root);
    equations?.refresh();
    if (focusTarget) root.querySelector(focusTarget)?.focus();
  }
  function refreshSessionStatus() {
    const e=state.exam;
    if(e?.phase==='break'){const c=getExamConfig(e.configId),end=e.breakStartedAt+resolveExamConfig(c,registry).breakMinutes*60000;root.querySelectorAll('[data-pyq-break-elapsed]').forEach(el=>{el.textContent=clock(Date.now()-e.breakStartedAt);});root.querySelectorAll('[data-pyq-break-remaining]').forEach(el=>{el.textContent=Date.now()<end?clock(end-Date.now()):'Now';});}
    const s=state.active;if(!s)return;
    root.querySelectorAll('[data-pyq-clock]').forEach(el=>{el.textContent=s.deadline?clock(s.deadline-Date.now()):duration(s.timeSpentMs.reduce((sum,n)=>sum+(n||0),0));});
    root.querySelectorAll('[data-pyq-resume-clock]').forEach(el=>{el.textContent=clock(s.deadline-Date.now());});
    // The confirmation is inline. Learners can still edit answers by tabbing
    // past it. Keep its visible text and the submit button description in sync.
    if (confirmSubmit) {
      const summary = root.querySelector(`#${uid}-submission`);
      const message = submissionText(s);
      if (summary && summary.textContent !== message) summary.textContent = message;
    }
    const count=root.querySelector('[data-pyq-answered]');if(count)count.textContent=`${s.responses.filter(answered).length} answered`;
    root.querySelectorAll('.pyq-palette button').forEach(el=>{const i=Number(el.dataset.value),q=registry.getQuestion(s.questionIds[i]),done=answered(s.responses[i]);el.classList.toggle('is-answered',done);el.classList.toggle('is-visited',!!s.visited[i]&&!done);el.setAttribute('aria-label',`Question ${i+1}: ${names[q.subject]} Q${q.questionNumber}, ${done?'answered':s.visited[i]?'visited, unanswered':'not visited'}${s.flags[i]?', flagged for review':''}`);});
    const clear=root.querySelector('[data-pyq-action="clear"]');if(clear)clear.disabled=readOnly||!answered(s.responses[displayIndex]);
    root.querySelectorAll('.pyq-option').forEach(el=>el.classList.toggle('is-selected',!!el.querySelector('input:checked')));
  }
  function prepare(spec) {
    if(readOnly)return;
    flushTime();pending=spec;view='instructions';clockAt=Date.now();render('h1');
  }
  function goto(index) {
    if(!state.active)return;
    const target=Math.max(0,Math.min(index,state.active.questionIds.length-1));
    if(readOnly){displayIndex=target;render('.pyq-question-meta');return;}
    if(updateSession((s,now)=>visitHistorical(s,target,now),false)){displayIndex=target;render('.pyq-question-meta');root.querySelector('.pyq-question')?.scrollIntoView({block:'start',behavior:'instant'});}
  }
  function click(event) {
    const b=event.target.closest?.('[data-pyq-action]');if(!b||!root.contains(b)||b.disabled)return;
    const action=b.dataset.pyqAction,value=b.dataset.value;
    if(action==='export'){flushTime();const data=backupRaw??JSON.stringify(state,null,2),url=URL.createObjectURL(new Blob([data],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='vedaris-pyq-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;}
    if(action==='hub'){changeView('hub');return;}
    if(action==='resume'){if(!state.active)return;view='session';displayIndex=state.active.index;clockAt=Date.now();if(!readOnly)updateSession((s,now)=>visitHistorical(s,s.index,now),false);render(view==='session'?'.pyq-question-meta':'h1');return;}
    if(action==='bank-prev'||action==='bank-next'){
      page+=action==='bank-prev'?-1:1;
      root.querySelector('[data-pyq-results]').innerHTML=resultsHTML(selectedQuestions());
      const next=root.querySelector(`[data-pyq-action="${action}"]:enabled`) ?? root.querySelector('.pyq-pagination button:enabled');
      next?.focus();
      return;
    }
    if(action==='history'){flushTime();reportId=value;reportFilter='all';view='report';render('h1');return;}
    if(action==='exam-history'){flushTime();examId=value;view='exam-report';render('h1');return;}
    if(action==='exam-paper-report'){reportId=value;reportFilter='all';view='report';render('h1');return;}
    if(action==='resume-exam'){if(!state.exam)return;if(state.exam.phase==='break'){view='break';confirmCancel=false;render('h1');return;}if(!state.active)return;view='session';displayIndex=state.active.index;clockAt=Date.now();if(!readOnly)updateSession((s,now)=>visitHistorical(s,s.index,now),false);render(view==='session'?'.pyq-question-meta':'h1');return;}
    if(action==='keep-exam'){confirmCancel=false;render('[data-pyq-action="ask-cancel-exam"]');return;}
    if(action==='report-filter'){reportFilter=value;render('[data-pyq-action="report-filter"][aria-pressed="true"]');return;}
    if(action==='question'){goto(Number(value));return;}
    if(action==='previous'||action==='next'){goto(displayIndex+(action==='next'?1:-1));return;}
    if(action==='cancel-submit'){confirmSubmit=false;render('[data-pyq-action="submit"]');return;}
    if(readOnly)return;
    if(action==='prepare-set'){
      const selected=selectedQuestions();if(!selected.length)return;
      const count=setCount==='all'?Math.min(500,selected.length):Math.min(Number(setCount),selected.length);
      const start=Math.floor(seed()/4294967296*Math.max(1,selected.length));
      const ids=Array.from({length:count},(_,i)=>selected[(start+i)%selected.length].id);
      const minutes=Number(setMinutes);if(setTimed&&(!Number.isInteger(minutes)||minutes<1||minutes>720)){writeNotice('Choose a whole number of minutes between 1 and 720.');return;}
      prepare({questionIds:ids,paperId:null,timed:setTimed,minutes:setTimed?minutes:null});return;
    }
    if(action==='prepare-exam'){try{resolveExamConfig(getExamConfig(value),registry);flushTime();pendingExam=value;view='exam-intro';clockAt=Date.now();render('h1');}catch(error){writeNotice(error.message);}return;}
    if(action==='start-exam'){
      if(!pendingExam||state.active||state.exam||!flushTime())return;
      try{const next=startExam(state,registry,pendingExam,{seed:seed(),now:Date.now()});if(!commit(next))return;pendingExam=null;displayIndex=0;view='session';confirmSubmit=false;clockAt=Date.now();render('.pyq-question-meta');}catch(error){writeNotice(error.message);}return;
    }
    if(action==='start-paper2'){
      if(!flushTime())return;
      try{const next=startSecondPaper(state,registry,{seed:seed(),now:Date.now()});if(!commit(next))return;displayIndex=0;view='session';confirmSubmit=false;confirmCancel=false;clockAt=Date.now();render('.pyq-question-meta');}catch(error){writeNotice(error.message);}return;
    }
    if(action==='ask-cancel-exam'){if(!state.exam)return;confirmCancel=true;confirmSubmit=false;render();root.querySelector('[data-pyq-action="cancel-exam"]')?.focus();return;}
    if(action==='cancel-exam'){
      if(!state.exam||!flushTime()||!state.exam)return;
      try{const id=state.exam.id,next=cancelExam(state,Date.now());if(!commit(next))return;confirmCancel=false;examId=id;view='exam-report';render('h1');}catch(error){writeNotice(error.message);}return;
    }
    if(action==='prepare-one'){prepare({questionIds:[value],paperId:null,timed:false,minutes:null});return;}
    if(action==='prepare-paper'){try{const paper=registry.getFullPaper(value);prepare({questionIds:paper.orderedQuestionIds,paperId:value,timed:true,minutes:paper.durationMinutes});}catch(error){writeNotice(error.message);}return;}
    if(action==='retry'){
      const s=state.history.find(item=>item.id===reportId);if(!s)return;
      const r=gradeHistorical(s,registry);const ids=r.rows.map((row,i)=>({row,id:s.questionIds[i]})).filter(({row})=>!['correct','bonus'].includes(row.status)).map(({id})=>id);
      if(ids.length)prepare({questionIds:ids,paperId:null,timed:false,minutes:null});return;
    }
    if(action==='start'){
      if(!pending)return;
      if(state.exam){writeNotice('A two-paper exam is in progress. Continue or end it first.');return;}
      if(state.active&&!root.querySelector('[data-pyq-replace]')?.checked){writeNotice('Confirm replacing the unfinished session, or return to resume it.');return;}
      if(!flushTime())return;
      try{
        let s=createHistoricalSession(registry,{...pending,bankId:state.bankId,seed:seed(),now:Date.now()});
        s=visitHistorical(s,0,Date.now());
        if(!storeSession(s))return;
        displayIndex=0;view='session';pending=null;confirmSubmit=false;clockAt=Date.now();render('.pyq-question-meta');
      }catch(error){writeNotice(error.message);}return;
    }
    if(action==='flag'){updateSession((s,now)=>toggleHistoricalFlag(s,displayIndex,now),true,'[data-pyq-action="flag"]');return;}
    if(action==='clear'){updateSession((s,now)=>answerHistorical(s,displayIndex,registry.getQuestion(s.questionIds[displayIndex]).type==='multiple'?[]:'',registry,now),true,'.pyq-question-meta');return;}
    if(action==='submit'){if(!flushTime()||!state.active)return;confirmSubmit=true;render();root.querySelector('[data-pyq-action="finish"]')?.focus();return;}
    if(action==='finish'){updateSession((s,now)=>finishHistorical(s,now));return;}
  }
  async function change(event) {
    const el=event.target;
    if(el.matches('[data-pyq-import]')){
      const file=el.files?.[0];if(!file||readOnly)return;
      // A cancelled replacement or failed import must allow retrying the same file.
      el.value='';
      try{if(file.size>2000000)throw new Error('Backup exceeds the 2 MB limit.');const imported=restoreExamWorkspace(await file.text(),registry,state.bankId);if(!imported)throw new Error('This backup does not match the reviewed question bank or contains invalid saved data.');if(disposed)return;if((state.active||state.exam||state.history.length||state.exams?.length)&&!confirm('Replace this browser’s active PYQ attempt and saved reports with this backup? Export the current backup first if you want to keep it.'))return;if(commit(imported)){view='hub';render();writeNotice('PYQ backup restored. Scores are recalculated from the reviewed answer keys.');root.querySelector('[data-pyq-notice]')?.focus();}}
      catch(error){writeNotice(error.message);}return;
    }
    if(el.matches('[data-pyq-filter]')){
      // Preserve the active native select and its type-ahead buffer. Keep the
      // count mounted so assistive technology receives the text change.
      const key = el.dataset.pyqFilter;
      filter[key] = el.value;
      if (key === 'subject') {
        filter.chapter = 'all';
        root.querySelector('[data-pyq-filter="chapter"]').innerHTML = chapterOptions();
      }
      page = 1;
      const selected = selectedQuestions();
      root.querySelector('[data-pyq-results]').innerHTML = resultsHTML(selected);
      root.querySelector(`#${uid}-matches`).textContent = matchText(selected);
      return;
    }
    if(el.matches('[data-pyq-set]')){
      const key = el.dataset.pyqSet;
      if(key==='count'){
        setCount=el.value;
        const selected=selectedQuestions();
        if(selected.length)root.querySelector('.pyq-start-row small').textContent=selectionSummary(selected);
      }
      if (key === 'minutes') setMinutes = el.value;
      if (key === 'timed') {
        setTimed = el.checked;
        root.querySelector('[data-pyq-set="minutes"]').closest('label').hidden = !setTimed;
      }
      return;
    }
    if(el.matches('[data-pyq-replace]')){const start=root.querySelector('[data-pyq-action="start"]');if(start)start.disabled=readOnly||!el.checked;return;}
    if(el.matches('[data-pyq-choice]')){
      if(readOnly||!state.active)return;
      const q=registry.getQuestion(state.active.questionIds[displayIndex]);
      const value=q.type==='multiple'?[...root.querySelectorAll('[data-pyq-choice]:checked')].map(n=>n.value):el.value;
      if(!updateSession((s,now)=>answerHistorical(s,displayIndex,value,registry,now),false))render();else refreshSessionStatus();
    }
  }
  function input(event) {
    const el=event.target;
    if(el.matches('[data-pyq-set="minutes"]')){setMinutes=el.value;return;}
    if(!el.matches('[data-pyq-numeric]')||readOnly||!state.active)return;
    const value=el.value;
    if(!updateSession((s,now)=>answerHistorical(s,displayIndex,value,registry,now),false)){
      if(root.contains(el)&&state.active)el.value=String(state.active.responses[displayIndex]??'');
    }else refreshSessionStatus();
  }
  function visibility(){flushTime();visible=!document.hidden;clockAt=Date.now();refreshSessionStatus();}
  function pagehide(){flushTime();}
  // A figure that cannot be fetched (for example, offline before it was ever
  // cached) gets an explicit, announced state instead of a silent broken image.
  function figureError(event){
    const img=event.target;if(!img?.matches?.('.pyq-figure img'))return;
    const figure=img.closest('.pyq-figure');if(!figure||figure.classList.contains('is-unavailable'))return;
    figure.classList.add('is-unavailable');
    // The failed image is now hidden. Its caption is the only remaining description.
    figure.querySelector('.pyq-figure-caption')?.removeAttribute('aria-hidden');
    // A polite status region that is attached empty and then filled is announced by
    // screen readers; one inserted with its text already present often is not.
    const note=document.createElement('span');note.className='pyq-asset-missing';note.setAttribute('role','status');
    figure.prepend(note);
    requestAnimationFrame(()=>{note.textContent='This figure could not be loaded. Its description is shown below; reconnect and reopen the question to load the figure.';});
  }
  root.addEventListener('click',click);root.addEventListener('change',change);root.addEventListener('input',input);root.addEventListener('error',figureError,true);
  document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',pagehide);
  render();
  // Expiry is checked on mount even when the visitor is browsing the bank.
  flushTime();
  const interval=setInterval(()=>{if(!failure)flushTime();refreshSessionStatus();},1000);
  const cleanup=()=>{if(disposed)return;flushTime();disposed=true;equations?.dispose();clearInterval(interval);root.removeEventListener('click',click);root.removeEventListener('change',change);root.removeEventListener('input',input);root.removeEventListener('error',figureError,true);document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',pagehide);};
  // The reader can be exploring a different question from the writer. Keep
  // its actual controls, keyboard focus, scroll and open disclosures in place.
  function syncReaderSession(session) {
    const value = session.responses[displayIndex];
    root.querySelectorAll('[data-pyq-choice]').forEach(input => {
      input.checked = Array.isArray(value) ? value.includes(input.value) : input.value === value;
    });
    const numeric = root.querySelector('[data-pyq-numeric]');
    if (numeric) numeric.value = value ?? '';
    const flag = root.querySelector('[data-pyq-action="flag"]');
    if (flag) flag.textContent = session.flags[displayIndex] ? '★ Unflag' : '☆ Flag for review';
    root.querySelectorAll('.pyq-palette button').forEach(button => {
      const flagged = !!session.flags[Number(button.dataset.value)];
      if (button.classList.contains('is-flagged') === flagged) return;
      button.classList.toggle('is-flagged', flagged);
      if (!flagged) button.querySelector('span')?.remove();
      else {
        const star = document.createElement('span');
        star.setAttribute('aria-hidden', 'true');
        star.textContent = '★';
        button.append(star);
      }
    });
    refreshSessionStatus();
  }
  cleanup.updateWorkspace=next=>{
    if(!readOnly||disposed)return;
    const signature=s=>JSON.stringify(s?{id:s.id,responses:s.responses,flags:s.flags,visited:s.visited}:null);
    const changed=signature(state.active)!==signature(next.active)||state.history.map(s=>s.id).join()!==next.history.map(s=>s.id).join()||JSON.stringify(state.exam?.phase??null)!==JSON.stringify(next.exam?.phase??null);
    const previous=state.active;state=next;
    if(view==='session'&&previous&&!state.active&&state.exam?.phase==='break'){view='break';render();}
    else if(view==='session'&&previous&&!state.active){const done=(state.exams??[]).find(e=>e.papers.some(p=>p?.id===previous.id));if(done){examId=done.id;view='exam-report';}else{reportId=previous.id;view=state.history.some(s=>s.id===reportId)?'report':'hub';}render();}
    else if(view==='break'&&state.exam?.phase!=='break'){view='hub';render();}
    else if(view==='session' && changed && previous && previous.id===state.active?.id &&
      previous.questionIds.length===state.active.questionIds.length &&
      previous.questionIds.every((id,i)=>id===state.active.questionIds[i])) syncReaderSession(state.active);
    else if(view!=='report'&&changed)render();
    else if(view==='report'&&!state.history.some(s=>s.id===reportId)){view='hub';render();}
    else refreshSessionStatus();
  };
  return cleanup;
}
