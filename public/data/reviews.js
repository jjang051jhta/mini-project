window.REVIEW_DATA = {
  title: "코드 리뷰 노트",
  subtitle: "프론트엔드 실습",
  reviews: [{
    id: "gik", student: "tjsdk4806", repository: "tjsdk4806/gik", title: "GIK 브랜드 웹사이트",
    description: "헤더 내비게이션과 메인 비주얼 슬라이드 구현",
    date: "2026-12-04", branch: "main", commit: "4bb855a3ae0ff901d9cdbd7b21514523959332d4",
    tags: ["HTML", "SCSS", "JavaScript"],
    scope: "헤더 · 메인 슬라이드", verification: "코드 검토 · 브라우저 실행 전",
    scopeNote: "과제 명세와 학습 범위가 제공되지 않아 점수를 매기지 않았습니다. 반응형 항목은 해당 내용을 배운 경우의 확장 과제입니다.",
    summary: "구조를 나누는 좋은 출발을 했어요. 이제 HTML, CSS, JavaScript가 실제 동작으로 이어지는 연결을 확인해 봅시다.",
    strengths: [
      { title: "역할에 맞춘 파일 분리", text: "HTML, 스타일, JavaScript와 이미지를 폴더로 나누어 코드를 찾아보기 쉽습니다.", path: "html/index.html", line: 18 },
      { title: "계층이 드러나는 메뉴 구조", text: "주 메뉴와 하위 메뉴를 중첩 목록으로 표현해 내비게이션의 관계가 드러납니다.", path: "html/index.html", line: 48 },
      { title: "슬라이드와 페이지 표시 연결", text: "Swiper에 페이드 효과와 클릭 가능한 페이지 표시를 설정했습니다.", path: "html/index.html", line: 180 }
    ],
    findings: [
      { id: "script-timing", kind: "required", category: "JavaScript", title: "HTML이 준비된 뒤 스크립트 실행하기",
        summary: "async=\"defer\"는 defer 속성으로 동작하지 않아요.", path: "html/index.html", line: 32,
        problem: "async는 존재 여부로 켜지는 속성입니다. 값을 defer로 써도 비동기 실행이 활성화됩니다. main.js가 HTML 파싱보다 먼저 실행되면 .gnb를 찾지 못해 이벤트 등록에서 오류가 날 수 있습니다.",
        before: '<script src="../js/main.js" async="defer"></script>',
        after: '<script src="../js/main.js" defer></script>', language: "HTML",
        hint: "defer 속성을 사용해 문서 파싱 후에 실행되도록 바꾸세요. main.js가 어떤 HTML 요소를 찾는지도 함께 확인해 보세요.",
        question: "async와 defer는 다운로드 시점과 실행 시점이 각각 어떻게 다를까요?",
        checks: ["개발자 도구를 열고 새로고침해 null 관련 오류가 없는지 확인하기", "메뉴 이벤트와 스크롤 시 헤더 변화가 동작하는지 확인하기"] },
      { id: "menu-state", kind: "required", category: "HTML · CSS · JS", title: "메뉴의 active 상태를 CSS와 연결하기",
        summary: "클래스는 바뀌지만 펼쳐지는 스타일이 빠져 있어요.", path: "js/main.js", line: 4,
        related: [{path: "css/layout.css", line: 5, label: "헤더 스타일 확인"}],
        problem: "마우스를 올리면 header에 active를 추가하지만, 연결된 CSS에 .header.active 규칙이 없습니다. 헤더는 높이 130px과 overflow: hidden으로 제한되어 있어 하위 메뉴가 펼쳐지지 않습니다.",
        before: 'gnb.addEventListener("mouseenter", () => {\n  header.classList.add("active");\n});',
        hint: "개발자 도구에서 active 클래스가 붙는지 먼저 보세요. 그다음 SCSS에 열린 상태의 스타일을 추가하고 CSS로 컴파일해 주세요. 메뉴의 실제 높이를 확인해 충분한 공간을 확보하세요.",
        question: "JavaScript가 바꾸는 상태와 CSS가 표현하는 상태는 어떻게 연결될까요?",
        checks: ["마우스를 올렸을 때 모든 하위 메뉴가 보이는지 확인하기", "가장 아래 하위 메뉴까지 마우스를 이동해 선택할 수 있는지 확인하기"] },
      { id: "responsive", kind: "optional", category: "반응형 CSS", title: "페이지 표시를 화면 안에 배치하기",
        summary: "반응형을 배웠다면 고정 좌표를 다시 살펴보세요.", path: "css/layout.css", line: 124,
        problem: "슬라이드의 페이지 표시가 left: 850px, top: 650px에 고정되어 있습니다. 폭이 850px보다 좁은 화면에서는 표시가 화면 밖으로 밀려납니다. 이 항목은 반응형이 과제 범위에 포함될 때 수정하세요.",
        before: '.main-visual .swiper-pagination {\n  left: 850px;\n  top: 650px;\n}',
        hint: "슬라이드 영역을 기준으로 정렬하고 화면 너비에 맞춰 위치와 여백이 변하게 해 보세요. 기존에 지정한 bottom 값과 top 값이 함께 남아 있는지도 살펴보세요.",
        question: "픽셀로 고정한 위치와 컨테이너 기준 정렬은 화면이 줄어들 때 어떤 차이가 날까요?",
        checks: ["학습 범위에 반응형이 포함되는지 확인하기", "375px, 768px, 1440px 화면에서 페이지 표시와 문구가 보이는지 확인하기"] }
    ],
    message: "HTML·스타일·JavaScript를 나누고 메뉴를 중첩 목록으로 구성한 점이 좋습니다. 이번에는 스크립트의 실행 시점과 메뉴의 active 상태를 우선 수정해 주세요. 수정한 뒤에는 새로고침 시 오류가 없는지, 가장 아래 하위 메뉴까지 선택할 수 있는지 직접 확인해 주세요. 각 변경의 이유를 커밋 메시지나 제출 설명에 적어 주면 좋겠습니다."
  }]
};
