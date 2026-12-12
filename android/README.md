# 메모통 안드로이드 앱 (TWA)

메모통 웹앱(https://memotong.vercel.app)을 구글 플레이에 올리기 위한 안드로이드 앱 프로젝트입니다.
[Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap) 1.28.1로 만든 TWA(Trusted Web Activity) 구조이며,
앱은 크롬 엔진으로 메모통 사이트를 앱 화면으로 엽니다. 사이트를 고치면 앱에도 바로 반영됩니다.

- 패키지 이름: `app.vercel.memotong.twa` (플레이에 처음 올린 뒤에는 바꿀 수 없습니다)
- 대상 API: 36(Android 16), 최소 API: 24(Android 7.0)
- 화면: 일반 앱 화면(위쪽 상태 표시줄 보임), 가로·세로 모두
- 사이트에 manifest.webmanifest·아이콘·개인정보처리방침(privacy.html)이 먼저 올라가 있어야 합니다 (claude/store-prep 브랜치 내용)
- 스토어 그래픽: `store/icon-512.png`(앱 아이콘), `store/feature-1024x500.png`(그래픽 이미지)

## 앱 파일 만들기 (GitHub Actions)

`android/` 폴더가 바뀌거나 저장소의 **Actions → 메모통 안드로이드 앱 빌드 → Run workflow**를 누르면 앱 파일이 만들어집니다.
실행이 끝나면 그 실행 화면 아래 **Artifacts**에서 받습니다.

- `memotong-preview-apk`: 안드로이드 휴대폰·태블릿에 바로 설치해 볼 수 있는 미리보기 앱
- `memotong-release-aab`: 플레이 콘솔에 올리는 파일. 업로드 키 비밀값이 있어야 서명되어 올릴 수 있습니다.

## 업로드 키 만들기 (처음 한 번)

키는 저장소에 절대 올리지 않고, 내 컴퓨터 보관본과 GitHub 비밀값에만 둡니다.
플레이 앱 서명(Play App Signing)을 쓰면 실제 배포 서명은 구글이 관리하고, 이 키는 "올리는 사람 확인용"이 됩니다.
잃어버려도 플레이 콘솔에서 재설정을 요청할 수 있습니다.

1. 자바가 있는 컴퓨터에서 터미널을 엽니다. 없다면 이 저장소의 **Code → Codespaces → Create codespace**로 연 화면의 터미널을 써도 됩니다.
2. 저장소 폴더 밖으로 나가서 키를 만듭니다. 비밀번호를 두 번 묻고, 이름 등은 입력하거나 엔터로 넘깁니다.
   ```
   cd ~
   keytool -genkeypair -v -keystore upload-keystore.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
   ```
3. 키 파일을 글자로 바꿔 복사합니다.
   ```
   base64 -w0 upload-keystore.jks
   ```
4. 저장소 **Settings → Secrets and variables → Actions → New repository secret**에서 두 값을 넣습니다.
   - `MEMOTONG_UPLOAD_KEYSTORE_BASE64`: 3번에서 복사한 글자
   - `MEMOTONG_KEYSTORE_PASSWORD`: 2번에서 정한 비밀번호
5. `upload-keystore.jks` 파일은 내 컴퓨터의 안전한 곳에 따로 보관하고, Codespace를 썼다면 파일과 Codespace를 지웁니다.
6. **Run workflow**를 다시 누르면 서명된 AAB가 만들어지고, 실행 요약에 업로드 키의 SHA-256 지문이 표시됩니다.

## 사이트와 앱 연결 (assetlinks.json)

플레이 콘솔에 AAB를 처음 올린 뒤 **테스트 및 출시 → 앱 무결성 → 앱 서명**에 나오는 "Digital Asset Links JSON"을
사이트의 `/.well-known/assetlinks.json`에 올려야 앱 위쪽의 주소창이 사라집니다.
앱 서명 키 지문과 업로드 키 지문을 함께 넣습니다.
