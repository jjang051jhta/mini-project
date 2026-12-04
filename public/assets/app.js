"use strict";

const data = window.REVIEW_DATA;
const content = document.querySelector("#review-content");
const studentList = document.querySelector("#student-list");
const search = document.querySelector("#search");
let currentReview;
let activeFilter = "all";
let toastTimer;
let historyEntries = [];
let historyReady = false;
let historyError = "";
let selectionRequest = 0;
const snapshotCache = new Map();
const escapeHTML = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (name) => {
  const paths = {
    link: '<path d="m10 13 4-4m-6 6-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 0 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0"/>',
    copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    print: '<path d="M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6z"/>',
    code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18"/>',
    book: '<path d="M3 3h6a3 3 0 0 1 3 3v15a4 4 0 0 0-4-3H3zm18 0h-6a3 3 0 0 0-3 3v15a4 4 0 0 1 4-3h5z"/>',
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.code}</svg>`;
};
const sourceURL = (review, path, line) => `https://github.com/${review.repository}/blob/${review.commit}/${path.split("/").map(encodeURIComponent).join("/")}${line ? `#L${line}` : ""}`;
const sourceLink = (review, item, label) => `<a class="source-link" href="${escapeHTML(sourceURL(review, item.path, item.fileOnly ? null : item.line))}" target="_blank" rel="noopener noreferrer">${icon("code")}${escapeHTML(label || (item.fileOnly ? item.path : `${item.path}:${item.line}`))}</a>`;
const progressKey = (review) => `review-notes:${review.repository}:${review.commit}${review.revisionId && review.revisionId !== "initial" ? `:${review.revisionId}` : ""}`;
const taskKey = (finding, index) => `${finding.id}:${index}`;
const optionalLabel = (review) => review.optionalLabel || "확장 학습";
const githubPagesURL = (repository) => {
  const [owner, name] = repository.split("/");
  return `https://${owner.toLowerCase()}.github.io/${encodeURIComponent(name)}/`;
};
const formatTime = (time) => new Intl.DateTimeFormat("ko-KR", {timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(time));
function versionsFor(review) {
  return [...historyEntries.filter(entry=>entry.reviewId===review.id).sort((a,b)=>Date.parse(b.reviewedAt)-Date.parse(a.reviewedAt)), {reviewId:review.id,revisionId:"initial",commit:data.reviews.find(base=>base.id===review.id).commit}];
}
function requiredCount(review) {
  return versionsFor(review)[0].requiredCount ?? review.findings.filter(finding=>finding.kind==="required").length;
}
function historyHTML(review) {
  const versions = versionsFor(review);
  const base = data.reviews.find(item=>item.id===review.id);
  return `<section class="history-panel" aria-label="누적 리뷰 이력"><div class="history-heading"><h2>누적 리뷰</h2><span>${versions.length}회 보존</span></div><label for="review-version">검토 시점<select id="review-version">${versions.map((entry,index)=>`<option value="${escapeHTML(entry.revisionId)}" ${entry.revisionId===(review.revisionId||"initial")?"selected":""}>${entry.revisionId==="initial"?`최초 리뷰 · ${escapeHTML(base.date)}`:`${index===0?"최신 · ":""}${escapeHTML(formatTime(entry.reviewedAt))}${entry.unchanged?" · 변경 없음":" · 새 커밋"}`} · ${entry.commit.slice(0,7)}</option>`).join("")}</select></label><p class="history-summary">${escapeHTML(review.changeSummary || "최초 리뷰를 보존하고 있습니다. 이후 검토 결과는 이력에 추가됩니다.")}</p>${review.historyWarning || historyError ? `<p class="history-error" role="status">${escapeHTML(review.historyWarning || historyError)}</p>`:""}</section>`;
}
function readProgress(review) {
  try {
    const saved = JSON.parse(localStorage.getItem(progressKey(review)) || "[]");
    return new Set(Array.isArray(saved) ? saved.filter((value) => typeof value === "string") : []);
  } catch { return new Set(); }
}
function tasksFor(review) {
  return review.findings.filter((finding) => finding.kind === (review.checklistKind || "required")).flatMap((finding) => finding.checks.map((text, index) => ({ key: taskKey(finding, index), text })));
}
function notify(message) {
  clearTimeout(toastTimer);
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3200);
}
async function copyText(text, success) {
  try {
    await navigator.clipboard.writeText(text);
    notify(success);
  } catch {
    const dialog = document.querySelector("#copy-dialog");
    const field = document.querySelector("#copy-value");
    field.value = text;
    dialog.showModal();
    field.focus();
    field.select();
  }
}
function renderStudentList() {
  const query = search.value.trim().toLocaleLowerCase();
  const reviews = data.reviews.filter((review) => [review.student, review.repository, review.title, ...review.tags].join(" ").toLocaleLowerCase().includes(query));
  studentList.innerHTML = reviews.map((review) => `<a class="student-link ${currentReview?.id === review.id ? "selected" : ""}" href="#review=${encodeURIComponent(review.id)}" ${currentReview?.id === review.id ? 'aria-current="page"' : ""}><span class="student-avatar" aria-hidden="true">${escapeHTML(review.title.slice(0, 1))}</span><span class="student-name">${escapeHTML(review.student)}<small>${escapeHTML(review.repository.split("/")[1])}</small></span><span class="student-count" aria-label="최신 리뷰 필수 수정 ${requiredCount(review)}건">${requiredCount(review)}</span></a>`).join("");
  document.querySelector("#review-count").textContent = `${reviews.length}`;
  document.querySelector("#search-empty").hidden = reviews.length !== 0;
}
function findingHTML(review, finding) {
  const required = finding.kind === "required";
  return `<details class="finding" data-kind="${finding.kind}" ${required || review.checklistKind === "optional" ? "open" : ""}>
    <summary><span class="finding-symbol ${required ? "required" : "optional"}" aria-hidden="true">${required ? "!" : "+"}</span><span class="finding-heading"><span class="finding-meta"><span class="badge ${finding.kind}">${required ? "필수 수정" : escapeHTML(optionalLabel(review))}</span><span>${escapeHTML(finding.category)}</span></span><span class="finding-title" role="heading" aria-level="3">${escapeHTML(finding.title)}</span><span class="finding-subtitle">${escapeHTML(finding.summary)}</span></span><span class="chevron" aria-hidden="true"></span></summary>
    <div class="finding-body"><div class="source-row">${sourceLink(review, finding)}${(finding.related || []).map((item) => sourceLink(review, item, item.label)).join("")}</div>
    <p>${escapeHTML(finding.problem)}</p>
    <div class="code-block"><div class="code-label"><span>현재 코드</span><span>${escapeHTML(finding.language || finding.category)}</span></div><pre><code>${escapeHTML(finding.before)}</code></pre></div>
    ${finding.after ? `<div class="code-block improved"><div class="code-label"><span>${icon("check")} 수정 예시</span></div><pre><code>${escapeHTML(finding.after)}</code></pre></div>` : ""}
    <div class="hint"><strong>수정 힌트</strong><p>${escapeHTML(finding.hint)}</p></div>
    <div class="think"><span>생각해 보기</span><p>${escapeHTML(finding.question)}</p></div>
    <div class="verification"><h4>수정 후 확인하기</h4><ul>${finding.checks.map((check) => `<li>${escapeHTML(check)}</li>`).join("")}</ul></div></div></details>`;
}
function progressHTML(review) {
  const tasks = tasksFor(review);
  const saved = readProgress(review);
  const done = tasks.filter((task) => saved.has(task.key)).length;
  return `<section class="progress-panel"><div class="panel-eyebrow">MY NEXT STEP</div><h2>하나씩 확인해 봐요</h2><p class="progress-caption">${review.checklistKind === "optional" ? "다음 구현 후 직접 확인할 항목" : "필수 수정 후 직접 확인할 항목"}</p><div class="progress-numbers"><strong id="progress-done">${done}</strong><span>/ ${tasks.length} 완료</span></div><progress id="task-progress" max="${tasks.length || 1}" value="${done}" aria-label="확인 항목 완료율"></progress><div class="task-list">${tasks.map((task) => `<label class="task"><input type="checkbox" data-task="${escapeHTML(task.key)}" ${saved.has(task.key) ? "checked" : ""}><span>${escapeHTML(task.text)}</span></label>`).join("")}</div><p class="storage-note" id="storage-note">체크 기록은 이 브라우저에만 저장돼요.<br>선생님께 자동 제출되지 않습니다.</p></section>`;
}
function renderReview(review) {
  const required = review.findings.filter((finding) => finding.kind === "required").length;
  const optional = review.findings.length - required;
  document.title = `${review.title} | ${data.title}`;
  content.innerHTML = `<div class="page-heading"><div><div class="eyebrow">FEEDBACK FOR YOUR NEXT COMMIT</div><h1>코드 리뷰 노트<span class="heading-dot">.</span></h1><p>좋은 코드를 발견하고, 다음 수정의 방향을 함께 찾아요.</p></div><button class="button" id="share-button">${icon("link")}리뷰 링크 복사</button></div>
    <article class="review-hero"><div class="hero-main"><div class="hero-kicker"><span class="repo-type">학생 프로젝트</span><span>${escapeHTML(review.scope)}</span></div><h2>${escapeHTML(review.title)}</h2><p>${escapeHTML(review.description)}</p><div class="hero-tags">${review.tags.map((tag) => `<span>${escapeHTML(tag)}</span>`).join("")}</div><div class="project-links"><a class="site-link button" href="${escapeHTML(githubPagesURL(review.repository))}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHTML(review.title)} GitHub Pages 사이트 보기 · 새 탭">${icon("link")}사이트 보기</a><a class="repository-link" href="https://github.com/${escapeHTML(review.repository)}" target="_blank" rel="noopener noreferrer">${icon("code")}${escapeHTML(review.repository)}</a></div></div><div class="hero-note"><span class="note-mark" aria-hidden="true">“</span><p>${escapeHTML(review.summary)}</p><span class="review-signature">이번 리뷰의 방향</span></div></article>
    <div class="review-meta"><span>검토일 <strong>${escapeHTML(review.reviewedAt ? formatTime(review.reviewedAt) : review.date.replaceAll("-", "."))}</strong></span><span>기준 커밋 <a href="https://github.com/${escapeHTML(review.repository)}/commit/${review.commit}" target="_blank" rel="noopener noreferrer"><code>${review.commit.slice(0, 7)}</code></a></span><span>${escapeHTML(review.verification)}</span></div>
    ${historyHTML(review)}
    <div class="review-layout"><div class="review-main"><section class="strengths"><div class="section-title"><span class="section-icon green">${icon("check")}</span><h2>이 점이 좋았어요</h2><span class="section-note">계속 가져갈 습관</span></div><div class="strength-list">${review.strengths.map((strength) => `<div class="strength"><h3>${escapeHTML(strength.title)}</h3><p>${escapeHTML(strength.text)}</p>${sourceLink(review, strength)}</div>`).join("")}</div></section>
    <section class="feedback-section" aria-labelledby="feedback-title"><div class="section-title"><span class="section-icon">${icon("code")}</span><h2 id="feedback-title">다음 커밋에서 바꿔볼 것</h2></div><div class="filter-tabs" role="group" aria-label="피드백 종류"><button data-filter="all" aria-pressed="true">전체 <span>${review.findings.length}</span></button><button data-filter="required" aria-pressed="false" ${required === 0 ? "disabled" : ""}>필수 수정 <span>${required}</span></button><button data-filter="optional" aria-pressed="false" ${optional === 0 ? "disabled" : ""}>${escapeHTML(optionalLabel(review))} <span>${optional}</span></button></div><div id="findings">${review.findings.map((finding) => findingHTML(review, finding)).join("")}</div><p class="scope-note">${icon("book")}<span>${escapeHTML(review.scopeNote)}</span></p></section>
    <section class="teacher-note"><div class="section-title"><h2>수정해보면 좋은 점</h2><button class="text-button" id="copy-feedback">${icon("copy")}피드백 복사</button></div><p>${escapeHTML(review.message)}</p><span class="note-end">수정 이유를 설명할 수 있다면, 한 걸음 더 성장한 거예요.</span></section></div>
    <aside class="review-aside" aria-label="나의 수정 체크리스트">${progressHTML(review)}<section class="submission-note"><span class="section-icon">${icon("book")}</span><h2>수정한 뒤에는</h2><p>변경한 코드를 커밋하고, 무엇을 왜 바꿨는지 정리해서 선생님께 제출해 주세요.</p><button class="text-button" id="print-review">${icon("print")}인쇄 / PDF 저장</button></section></aside></div>`;
  document.querySelector("#share-button").addEventListener("click", () => {
    const url = new URL(location.href);
    url.hash = new URLSearchParams({review:review.id,revision:review.revisionId||"initial"}).toString();
    if (url.protocol === "file:") { notify("게시 후 사이트에서 공유 링크를 복사해 주세요."); return; }
    copyText(url.href, "이 학생의 리뷰 링크를 복사했어요.");
  });
  document.querySelector("#copy-feedback").addEventListener("click", () => copyText(`[${review.title} · ${review.student}]\n\n${review.message}`, "피드백을 복사했어요."));
  document.querySelector("#print-review").addEventListener("click", () => window.print());
  document.querySelector("#review-version").addEventListener("change", (event) => {
    location.hash = new URLSearchParams({review:review.id,revision:event.target.value}).toString();
  });
  content.querySelectorAll("[data-filter]").forEach((button) => button.addEventListener("click", () => applyFilter(button.dataset.filter)));
  content.querySelectorAll("[data-task]").forEach((input) => input.addEventListener("change", () => {
    const selected = [...content.querySelectorAll("[data-task]:checked")].map((item) => item.dataset.task);
    try { localStorage.setItem(progressKey(review), JSON.stringify(selected)); }
    catch { document.querySelector("#storage-note").textContent = "브라우저 저장을 사용할 수 없어 새로고침하면 체크가 초기화됩니다."; }
    document.querySelector("#progress-done").textContent = `${selected.length}`;
    document.querySelector("#task-progress").value = selected.length;
  }));
  applyFilter(activeFilter);
}
function applyFilter(filter) {
  activeFilter = filter;
  content.querySelectorAll("[data-filter]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.filter === filter)));
  content.querySelectorAll(".finding").forEach((finding) => {
    finding.hidden = filter !== "all" && finding.dataset.kind !== filter;
    if (!finding.hidden && filter !== "all") finding.open = true;
  });
}
async function selectReview() {
  const request = ++selectionRequest;
  const restoreFocus = document.activeElement?.id === "review-version";
  const params = new URLSearchParams(location.hash.slice(1));
  const id = params.get("review");
  const base = data.reviews.find((item) => item.id === id) || data.reviews[0];
  if (!base) { content.innerHTML = '<div class="empty-page"><h1>아직 등록된 리뷰가 없어요</h1><p>리뷰가 등록되면 이곳에서 확인할 수 있습니다.</p></div>'; renderStudentList(); return; }
  const versions = versionsFor(base);
  const requested = params.get("revision");
  const selected = (requested ? versions.find(version=>version.revisionId===requested) : versions[0]) || versions.at(-1);
  let review = {...base,revisionId:"initial"};
  if(selected.revisionId !== "initial") {
    content.setAttribute("aria-busy","true");
    try {
      let snapshot = snapshotCache.get(selected.file);
      if(!snapshot) {
        const response = await fetch(new URL(selected.file,document.baseURI));
        if(!response.ok) throw new Error("Snapshot request failed");
        snapshot = await response.json();
        if(snapshot.id!==base.id || snapshot.repository!==base.repository || snapshot.commit!==selected.commit || snapshot.revisionId!==selected.revisionId || snapshot.reviewedAt!==selected.reviewedAt || !Array.isArray(snapshot.findings) || !Array.isArray(snapshot.strengths) || typeof snapshot.message!=="string") throw new Error("Invalid snapshot");
        snapshotCache.set(selected.file,snapshot);
      }
      review = snapshot;
    } catch {
      review.historyWarning = "선택한 이력을 불러오지 못해 최초 리뷰를 표시합니다. 잠시 후 새로고침해 주세요.";
    }
  }
  if(request !== selectionRequest) return;
  content.removeAttribute("aria-busy");
  currentReview = review;
  activeFilter = "all";
  renderReview(review);
  renderStudentList();
  if(restoreFocus) document.querySelector("#review-version")?.focus();
  if(id && id !== review.id) notify("해당 리뷰를 찾지 못해 첫 번째 리뷰를 표시했어요.");
  else if(requested && !versions.some(version=>version.revisionId===requested) && historyReady) notify("해당 검토 시점이 없어 최초 리뷰를 표시했어요.");
}
async function loadHistory() {
  try {
    const response = await fetch(new URL("./data/history/index.json",document.baseURI),{cache:"no-store"});
    if(!response.ok) throw new Error("Index request failed");
    const index = await response.json();
    if(index.schemaVersion!==1 || !Array.isArray(index.entries)) throw new Error("Invalid history index");
    const seen = new Set();
    for(const entry of index.entries) {
      const key = `${entry.reviewId}:${entry.revisionId}`;
      if(!data.reviews.some(review=>review.id===entry.reviewId) || !/^\d{8}t\d{6}z$/.test(entry.revisionId) || !/^[a-f0-9]{40}$/.test(entry.commit) || Number.isNaN(Date.parse(entry.reviewedAt)) || entry.file!==`data/history/${entry.reviewId}/${entry.revisionId}.json` || !Number.isInteger(entry.requiredCount) || entry.requiredCount<0 || seen.has(key)) throw new Error("Invalid history entry");
      seen.add(key);
    }
    historyEntries = index.entries;
    historyError = "";
  } catch {
    historyError = "누적 이력을 불러오지 못해 최초 리뷰를 표시합니다. 온라인 상태에서 새로고침해 주세요.";
  }
  historyReady = true;
  selectReview();
}
search.addEventListener("input", renderStudentList);
window.addEventListener("hashchange", selectReview);
window.addEventListener("storage", (event) => { if (currentReview && event.key === progressKey(currentReview)) renderReview(currentReview); });
let printState;
window.addEventListener("beforeprint", () => {
  printState = [...content.querySelectorAll(".finding")].map((finding) => ({ finding, open: finding.open, hidden: finding.hidden }));
  printState.forEach(({finding}) => { finding.open = true; finding.hidden = false; });
});
window.addEventListener("afterprint", () => { printState?.forEach(({finding, open, hidden}) => { finding.open = open; finding.hidden = hidden; }); });
selectReview();
loadHistory();
