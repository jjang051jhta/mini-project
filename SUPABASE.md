# 리뷰의 Supabase 누적 저장

프로젝트: `https://heaybozpxfgzmzduosam.supabase.co`
사용자가 SQL Editor에서 DB 구조와 기존 96건을 저장했다고 확인했습니다.
자동 저장 코드는 연결되어 있으며 로컬 `.env`의 백엔드 Secret key 등록 및 실제 동기화 응답 검증이 남아 있습니다.

## 최초 연결

1. Supabase 대시보드에서 프로젝트를 만듭니다. 프로젝트 생성 화면에서 요금제와 지역을 확인하세요.
2. SQL Editor에서 `supabase/migrations/202612070001_review_snapshots.sql` 전체를 실행합니다.
3. `.env.example`을 `.env`로 복사하고 프로젝트 URL과 백엔드 Secret key를 입력합니다.
   `SUPABASE_SERVICE_ROLE_KEY` 이름의 이전 service_role 키도 지원합니다.
   키는 채팅, GitHub 커밋, `public/`에 넣지 않습니다. `.env`는 Git에서 제외됩니다.
4. `npm run db:check`로 내보낼 데이터 수를 확인하고 `npm run db:sync`로 최초 리뷰와 모든 누적 이력을 저장합니다.
5. Table Editor의 `review_snapshots`에서 수량과 학생·검토 시점·커밋을 확인합니다.

## 이후 첨삭

`node scripts/append-review.mjs <batch.json>`이 로컬 이력을 만든 뒤 설정된 Supabase로 동기화합니다.
최초 리뷰와 누적 이력을 재전송하더라도 같은 학생·검토 시점·내용은 중복 생성되지 않습니다.
기존 내용과 다르면 덮어쓰지 않고 실패합니다. DB에서도 과거 행의 수정·삭제를 차단합니다.
실패해도 JSON 이력은 보존됩니다. `npm run db:sync`를 다시 실행해 저장을 복구하세요.
인증 설정이 없거나 DB가 거부하면 저장 명령은 실패로 종료합니다. 로컬 JSON은 보존되며 DB 저장 성공으로 처리하지 않습니다.

사이트는 계속 GitHub Pages의 JSON을 읽습니다. 학생이 DB 비밀키를 받을 필요가 없습니다.
DB 테이블은 RLS를 활성화하고 익명·로그인 사용자의 접근을 허용하지 않습니다.
백엔드 키만 ingestion 함수를 호출할 수 있습니다. SQL Editor에서는 관리자로 내용을 조회할 수 있습니다.
이 변경은 2시간 Codex 자동화의 실행 조건을 바꾸지 않습니다.

실제 DB 저장 완료는 `db:sync`의 응답으로 확인합니다. 코드 준비와 DB 연결 완료를 구분하세요.
