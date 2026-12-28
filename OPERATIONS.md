# 글감 데스크 2단계 — 단일 사용자 지식·집필 작업실

## 변경 사항
- Firebase 이메일/비밀번호 로그인. 브라우저 UI는 인증과 서버의 owner UID 검증, DB 읽기가 끝난 뒤에만 표시한다. 가입 화면은 없다.
- /api/session, /api/claude, /api/search는 Firebase ID 토큰을 Firebase Auth REST API로 확인하고 지정 UID만 허용한다. 요청 길이·모델·토큰·웹검색 호출 수 제한.
- 기존 `posts` 경로를 유지한다. 기존 항목은 기본값을 채워 읽으며, 자료를 자동 삭제하거나 이동하지 않는다.
- 수정 시 로컬 복구본을 저장하고 서버 transaction으로 revision을 비교한다. 다른 기기 수정과 충돌하면 기존 서버 데이터를 덮어쓰지 않고 로컬 복구본을 남긴다. 실패한 저장은 설정에서 재시도.
- JSON 백업(v2)은 원고, 지식 자산 및 복구 기록 포함. v1(기존 posts 객체)도 읽는다. 가져오기는 기존과 다른 동일 ID를 별도 복구본으로 보존하고 서버 저장을 요청한다.
- 프로젝트·글 유형·태그·독자, 지식 자산, AI 수정안 비교·수정·채택, 편집본 수동 저장/복원, 보관함, Markdown 내보내기, 발행 전 검증. AI 성공 요청 토큰 사용량은 현재 브라우저에 표시(청구액 또는 서버 전체 사용량이 아님).

## 운영 전 준비(필수, 운영 Firebase·Netlify는 자동 변경하지 않음)
1. **현재 운영 JSON 전체 백업**을 다운로드하고 Firebase Realtime Database 콘솔에서 별도 JSON 내보내기. 복구 테스트는 복제 DB 또는 에뮬레이터에서 수행.
2. Firebase Authentication > Sign-in method에서 **Email/Password**만 필요한 범위에서 활성화. Users에서 본인 이메일·비밀번호로 사용자를 직접 추가한 후 UID를 기록한다. 비밀번호는 GitHub 또는 AI 대화에 입력하지 않는다. 운영 도메인을 승인된 도메인에 추가해야 할 수 있다.
3. Netlify 환경변수: 기존 `ANTHROPIC_API_KEY` 유지, `FIREBASE_WEB_API_KEY`에는 웹앱 설정의 API key, `FIREBASE_OWNER_UID`에는 위 UID를 설정. Edge Functions 실행 범위에 설정한다. 사용자 비밀번호나 Admin SDK 서비스 계정 키는 필요 없다.
4. 콘솔에서 실제 Realtime Database 보안 규칙을 백업·검토한 후 `database.rules.example.json`의 두 UID 자리표시자를 실제 UID로 교체한다. 기존에 다른 데이터를 공유하고 있으면 전체 규칙 덮어쓰기 금지: posts 경로에만 해당 조건을 병합하고 상위 경로의 공개 읽기/쓰기도 제거한다. Firebase 콘솔의 규칙 시뮬레이터에서 로그인한 본인/다른 UID/미인증 읽기·쓰기를 각각 확인.
5. 별도 테스트 배포에서는 운영 앱의 Firebase 기본 설정을 복제 프로젝트의 웹앱 설정으로 교체하고 해당 테스트 UID·환경변수로 해당 계정 로그인, 기존 글 건수·내용 비교, 새 글 및 수정, 재로그인, JSON 백업·복구, 여러 기기 충돌, AI 호출을 시험한다. 본인 외에는 읽기와 AI 호출이 거절되어야 한다. 테스트 브랜치에서 운영 데이터베이스에 쓰지 말 것.
6. 통과 후에만 운영 배포. Netlify의 Edge Functions 폴더는 `netlify/edge-functions`. 이전 `netlify/functions`의 동일 프록시 경로는 제거되어야 하며 구버전 배포 URL도 외부에서 접근되지 않도록 검토한다.

## 일상 운영
- 로그인 후 보관함/프로젝트/유형 필터를 사용한다. 원고 삭제 대신 보관을 쓴다.
- 지식 자산은 독립적으로 작성하고 '나의 노하우'에서 가져온다. 다른 사람의 사례는 공개 동의, 익명화와 인용 검증을 거친다.
- AI 수정안은 본문에 자동 반영되지 않는다. 편집본을 보존하고, 비교 및 필요한 수정 후 채택한다.
- 검증 항목은 출처·메모를 남겨 확인하거나 본문에서 제외한다. 발행 완료 전 체크리스트, 실제 발행 URL·플랫폼을 확인한다. SEO는 글 유형에 따라 자율적으로 활용한다.
- 주 1회 또는 중요한 수정 직후 JSON을 외부의 안전한 곳에 보관한다. 동기화가 실패하면 로컬 사본을 다운로드하고 저장 재시도. 브라우저 localStorage는 암호화 금고가 아니므로 공용 PC에서 사용하지 않는다.
- Anthropic 콘솔에서 실제 청구액·월 예산/사용 제한을 관리한다. 앱의 토큰 기록은 해당 기기의 참고용 지표이며 중앙화된 요금/일일 한도는 아직 아니다.

## 미구현 및 이후 개발
Notion 자동 연동, 다중 발행 URL, 책·강의 목차 구성, 중앙 사용량/비용 한도, 공유/멀티테넌트는 별도 기능이다. 실제 사용과 배포 검증 이후 진행한다.

## 참고 문서
- [Netlify Edge Functions](https://docs.netlify.com/build/edge-functions/get-started/)
- [Edge Function 환경 변수](https://docs.netlify.com/build/edge-functions/environment-variables/)
- [Firebase Auth REST API — Get user data](https://firebase.google.com/docs/reference/rest/auth/#section-get-account-info)
