# 코드 리뷰 노트

학생별 GitHub 코드 리뷰를 공유하는 정적 사이트입니다. HTML·CSS·JavaScript로 구성되어 별도 설치나 빌드가 필요 없습니다.

## 로컬에서 보기

Node.js 22 이상에서 실행합니다.

```sh
npm start
```

브라우저에서 http://127.0.0.1:4173/mini-project/ 를 엽니다. `npm test`로 리뷰 데이터와 정적 파일 경로를 확인할 수 있습니다.

## GitHub Pages

저장소의 Settings → Pages → Build and deployment → Source에서 **GitHub Actions**를 선택합니다. `main`에 변경을 올리면 `.github/workflows/pages.yml`이 검증 후 `public` 폴더만 게시합니다. 필요하면 Actions의 **Publish review notes**에서 Run workflow를 실행합니다.

예상 게시 주소: https://jjang051jhta.github.io/mini-project/

학생별 링크는 게시 사이트에서 **리뷰 링크 복사**로 받습니다. 예: `https://jjang051jhta.github.io/mini-project/#review=gik`.

각 리뷰 상단의 **사이트 보기**는 학생 저장소의 GitHub Pages 주소(`https://<계정>.github.io/<저장소>/`)를 새 탭으로 엽니다. 저장소 이름의 대소문자를 유지하며, 최초 리뷰와 누적 리뷰 모두 같은 학생 사이트로 연결됩니다. Pages를 아직 활성화하지 않은 학생의 주소는 게시 준비 전까지 열리지 않을 수 있습니다.

## 학생 리뷰 추가

`public/data/reviews.js`의 `reviews` 배열에 리뷰 객체를 추가합니다. 현재 GIK 리뷰를 복사하고 해당 학생에게 맞게 작성하세요.

- `id`: 중복 없는 영문·숫자·하이픈 ID. 학생별 공유 링크에 사용하므로 게시 후 유지합니다.
- `student`, `repository`, `title`, `description`: 학생 계정과 저장소, 프로젝트 소개.
- `date`, `branch`, `commit`: 검토일과 실제 검토한 40자리 커밋 SHA.
- `scope`, `scopeNote`, `verification`: 과제 범위와 확인 한계, 실제 실행 여부.
- `tags`, `summary`, `strengths`: 사용 기술, 리뷰 방향, 근거가 있는 잘한 점.
- `findings`: `kind`가 `required`이면 필수 수정, `optional`이면 확장 학습입니다. 각 항목에 `id`, `category`, `title`, `summary`, `path`, `line`, `problem`, `before`, `hint`, `question`, `checks`를 작성합니다. `after`는 수정 예시가 있을 때만 추가합니다.
- `message`: 학생에게 전달할 피드백.
- 화면에서 `message`의 제목은 **수정해보면 좋은 점**입니다.

초기 설정 단계의 리뷰처럼 필수 수정 대신 다음 구현을 제안하는 경우, `optionalLabel: "다음 구현"`, `checklistKind: "optional"`을 지정합니다. 해당 리뷰의 제안 항목과 체크리스트가 다음 구현 기준으로 표시됩니다. 기본값은 확장 학습과 필수 수정 체크리스트입니다.

코드 위치는 `path`와 `line`을 검토 커밋에 연결합니다. 파일을 읽고 확인한 줄 번호를 사용하세요. 내용이 없는 파일처럼 줄 번호가 존재하지 않으면 `fileOnly: true`를 지정하고 `line`을 생략해 파일 자체에 연결합니다. 실제 검토하지 않은 학생이나 미확인 사실은 게시하지 않습니다. 리뷰를 추가한 뒤 `npm test`를 실행합니다.

## 체크리스트와 데이터

체크 기록은 학생 브라우저의 localStorage에만 저장됩니다. 최초 리뷰의 기존 기록은 유지하고 새 리뷰는 검토 시점별로 분리합니다. 선생님에게 전송되거나 학생 간 공유되지 않습니다. 브라우저 저장을 차단해도 페이지는 동작하지만 기록은 유지되지 않습니다.

## 누적 리뷰

기존 여섯 리뷰는 `public/data/reviews.js`에 그대로 보존합니다. 이후 검토는 시각별 JSON으로 추가하고 사이트의 **누적 리뷰 → 검토 시점**에서 선택합니다. 기존 학생별 링크는 최신 리뷰를 표시하고 **리뷰 링크 복사**는 선택한 검토 시점을 고정합니다. `#review=gik&revision=initial`처럼 최초 리뷰도 계속 열 수 있습니다.

매시간 여섯 저장소를 검토하는 운영 절차와 입력 형식은 [HOURLY_REVIEW.md](HOURLY_REVIEW.md)에 있습니다. 자동화가 리뷰를 작성한 뒤 다음 명령으로 추가합니다.

```sh
node scripts/append-review.mjs .review-batches/<실행-ID>.json
npm test
```

변경이 없는 시간에도 **변경 없음**과 실제 확인 시각을 남깁니다. 원본 해시·과거 JSON의 해시·이력 인덱스 보존 검사를 통과해야 게시됩니다. GitHub Actions는 이전 커밋과 비교해 과거 이력의 삭제·수정을 차단합니다. 테스트용 이력은 임시 디렉터리에만 생성하며 게시하지 않습니다.

GitHub Pages는 정적 공개 사이트입니다. 학생별 링크는 바로가기이며 접근 제한 기능은 아닙니다. 이름·연락처·점수 없이 GitHub 계정과 코드 리뷰만 포함합니다.

현재 등록된 리뷰:

- `tjsdk4806/gik`: `4bb855a3ae0ff901d9cdbd7b21514523959332d4` 커밋의 헤더와 슬라이드 코드 검토.
- `fortykal/aimos`: `080ca579c158168b3b09727b2e34ef742c66f96b` 커밋의 초기 설정과 문서 구조 검토. 배포 HTML 응답도 확인했습니다.
- `heyjh95/DAEWOONG`: `52441d509c91b19b68195846ff667a404a2cebec` 커밋의 헤더·뉴스 카드·스크롤 코드 검토. 공개 페이지의 reset CSS 404, 화면 배치, 접근성 이름과 스크롤 동작도 확인했습니다.
- `zo2kim/orlic`: `61de87928c8c9d565e417cbf3f7c4be9ab602433` 커밋의 헤더·리다이렉트·SCSS 연결 검토. 공개 시작 주소의 반복 새로고침, 본문 페이지에 실제 적용된 CSS와 DOM 구조도 확인했습니다.
- `ha-yoong/allinkbeauty`: `master`의 `cfcb21ec8112efc97402f877bc1fcbae85b1ad1e` 커밋 검토. 학생 Pages는 비활성이며, 검토 커밋을 임시 로컬 서버에서 재현해 CSS·이미지 로드, 로고 접근성 이름과 작은 화면의 배치를 확인했습니다.
- `KimDaeHo-CD/RAVELIN`: `d9293412ab2781418e36c78c942251fbcb7be778` 커밋 검토. 배포 파일과 커밋의 일치를 확인하고 호버·Tab 탐색·계정 메뉴 토글·접근성 이름·루트 CSS 상대 경로를 검증했습니다.

GIK·AIMOS 학생 페이지의 브라우저 실행 검증은 하지 않았습니다. DAEWOONG·ORLIC·RAVELIN은 공개 페이지를 별도 임시 브라우저에서 확인했습니다. Allin K Beauty는 검토 커밋의 로컬 재현 화면을 확인했습니다. 리뷰 공유 사이트 자체의 화면·필터·체크리스트 동작도 별도로 검증합니다.
