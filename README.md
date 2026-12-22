# VoiceNgon

VoiceNgon là workspace local chỉ dành cho việc tạo voice bằng OmniVoice:

- Text to Speech và tạo nhiều biến thể WAV.
- Thư viện voice preset, voice clone, yêu thích, chỉnh sửa và xoá.
- Tạo voice clone từ file tham chiếu có transcript chính xác.
- Quy tắc phát âm.
- Xuất phụ đề SRT/VTT/TXT/JSON với timestamp Whisper và preview trực tiếp.
- Generation History, REST API và JSON-RPC Agent cho các luồng voice.

Phiên bản này không có Speech to Text, tạo nhạc/song hoặc tạo sound effect.
Các worker, route, menu và runtime model tương ứng đã được loại khỏi bản sao.

## Chạy giao diện và API

Yêu cầu Node.js 20+.

```bash
npm install
cp .env.example .env
npm run dev
```

`npm run dev` khởi động Express API, Vite và mở thẳng cửa sổ VoiceNgon native.
Workspace nằm ở `http://127.0.0.1:5173/app/text-to-speech/`, API ở
`http://127.0.0.1:8787/`. Chạy production bằng:

```bash
npm run build
npm start
```

## OmniVoice MLX và Whisper local

Trong lúc phát triển hoặc build runtime, dùng Python environment riêng:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r python/requirements.txt
```

VoiceNgon mặc định chỉ dùng runtime Whisper đã đóng trong `vendor/whisper/<platform>/`.
Source Python nằm ở `python/whisper_transcribe.py`; script build sẽ tạo worker PyInstaller
onedir gồm executable và `_internal/`, rồi gom faster-whisper, native runtime và checkpoint
multilingual vào cùng thư mục để bản phát hành không cần Python/package/model bên ngoài.
Bản macOS arm64 hiện tại đã có sẵn runtime và model `large-v3-turbo` (~1,5 GB). Chuẩn bị lại
runtime cho máy phát hành bằng:

```bash
npm run prepare:vendor-whisper
```

Lệnh trên chỉ cần mạng ở bước build để tải dependency/model. Sau khi đã đóng gói,
VoiceNgon chạy Whisper local từ `vendor/whisper`, không gọi dịch vụ transcription bên ngoài.
Trong lúc phát triển, nếu cần kiểm tra source Python trước khi build target mới, có thể
tạm cho phép fallback bằng `WHISPER_REQUIRE_BUNDLED=false`; mặc định và bản phát hành
đều giữ `true` để không phụ thuộc Python/package ngoài.

OmniVoice chạy duy nhất qua MLX-Audio trên Apple Silicon. Trong lúc phát triển, có thể
trỏ tới Python environment đã cài `mlx` và `mlx-audio`:

```dotenv
OMNIVOICE_PYTHON=/absolute/path/to/VoiceNgon/.venv/bin/python
```

Model OmniVoice được nạp lazy hoặc preload tùy `RUNTIME_PRELOAD_SPEECH`. Endpoint
`GET /api/health` cho biết worker đang `idle`, `loading`, `ready` hay `error`.
Có thể chạy `npm run diagnose:acceleration` để in hardware/runtime/package
capabilities mà không cài đặt hay in khóa bí mật.

Cấu hình được tối ưu cố định cho Apple M5 Pro 48GB. OmniVoice dùng MLX/Metal và
model BF16; worker được giữ sống và wire bộ nhớ Metal để model không bị đẩy ra
giữa các lần tạo. Mặc định tạo giọng dùng 32 diffusion steps (RTF ~0,17 trên M5 Pro).
Whisper dùng `WHISPER_MODEL=large-v3-turbo`, CPU int8 trên mọi lõi Super +
Performance, vì faster-whisper/CTranslate2 chưa hỗ trợ `mps`. Có thể đặt
`WHISPER_MODEL_DIR`, `WHISPER_COMPUTE_TYPE` và `WHISPER_CPU_THREADS` trong `.env`.

Worker giữ tối đa 32 voice-clone prompt gần đây trong RAM và mã hóa reference chưa
chuẩn bị một lần rồi tái sử dụng. Có thể đổi giới hạn bằng
`OMNIVOICE_PROMPT_CACHE_SIZE`. Khi `RUNTIME_PRELOAD_SPEECH=true`, warm-up ngắn
`OMNIVOICE_WARMUP_STEPS=8` được chạy để giảm độ trễ yêu cầu đầu tiên; đặt
`RUNTIME_PRELOAD_SPEECH=false` nếu ưu tiên mở app nhanh nhất.

### Prompt và ngôn ngữ của giọng

Mỗi voice chỉ dùng ngôn ngữ gốc của audio tham chiếu. Settings hiển thị ngôn ngữ
cố định; API có thể bỏ `language`, hoặc gửi đúng ngôn ngữ đó để kiểm tra. Yêu cầu
khác ngôn ngữ bị từ chối trước khi chạy model. Với nhiều speaker, mỗi speaker dùng
ngôn ngữ của voice riêng; không gửi một ngôn ngữ override cho cả bài đa ngôn ngữ.
Nội dung nhập cần cùng ngôn ngữ với giọng, không được dịch tự động. Đây là ràng buộc
điều kiện của model/API, không phải bộ nhận diện ngôn ngữ hay bảo đảm phát âm tuyệt đối.

Prompt NPZ lưu `language`, `prompt_version`, transcript NFC và audio tokens int32
theo `[time, 8]`. Ngôn ngữ được đưa vào thẻ điều kiện gốc của OmniVoice; không chèn
câu lệnh vào transcript hoặc thay lời đã nói trong audio. Transcript sửa trong hồ sơ
được dùng ngay, không bị cache prompt cũ che mất. Không thể đổi ngôn ngữ của một
voice đã có; cần tạo voice mới bằng audio đúng ngôn ngữ.

Kiểm kê/chuẩn hoá prompt (dùng Python đã cài NumPy):

```bash
python python/voice_prompt.py --report /tmp/voicengon-prompt-audit.json
python python/voice_prompt.py --apply --report /tmp/voicengon-prompt-result.json
node --test shared/voice-language.test.js
python -m unittest discover -s python -p 'test_voice_prompt.py'
```

Chuẩn hoá giữ nguyên audio tokens và sao lưu trước khi ghi. Không tự cắt hoặc kéo
dài mẫu ngoài 3–10 giây. Chỉ dùng `--prune-outside-range --expected-prune-count N`
cùng `--apply` sau khi kiểm kê và được yêu cầu xoá: file riêng của giọng bị loại
được chuyển vào một thư mục xác định trong Thùng rác; file dùng chung và History
được giữ nguyên. Báo cáo trả về đường dẫn phục hồi và danh sách ID đã loại.

Model MLX mặc định là bản BF16 được dùng trong bản phát hành Apple Silicon:

```dotenv
OMNIVOICE_PYTHON=/absolute/path/to/mlx-enabled/bin/python
OMNIVOICE_MLX_MODEL=mlx-community/OmniVoice-bf16
```

Worker MLX cache token của reference voice, đọc prompt NumPy trực tiếp mà không
nạp PyTorch. `OMNIVOICE_MLX_DURATION_SCALE=1.0` giữ nguyên target duration của
model; bài ước lượng dài hơn 30 giây được chia theo dấu câu thành các
đoạn khoảng 15 giây trước khi ghép mượt để giảm lỗi lặp hoặc nuốt câu.

### Chuẩn hoá văn bản, tốc độ và đo chất lượng

Với giọng tiếng Việt, công tắc **Chuẩn hoá văn bản** (mặc định bật) đọc số, ngày
giờ, tiền, phần trăm, đơn vị và viết tắt phổ biến thành chữ trước khi chia đoạn
(`shared/vietnamese-text.js`); API bật bằng `normalizeText: true`. Số bước suy luận
mặc định là 16. Đo trên giọng Adam v3 (54 mẫu), 12/16/24 bước cho độ đúng chữ và độ
giống giọng tương đương nhưng RTF lần lượt khoảng 0,45 / 0,58 / 0,85; tăng `steps` nếu
cần thử thêm. `guidanceScale` (1–4, mặc định 2) có thể gửi qua API. Nút Huỷ trên
giao diện dừng việc tạo trước đoạn hoặc biến thể kế tiếp.

```bash
npm test                 # test Node
npm run test:python      # test voice prompt (Python đóng gói sẵn)
node scripts/benchmark-tts.mjs --steps 16,24 --temps 4.5 --seeds 1,2 --out /tmp/bench
```

Benchmark chạy worker trực tiếp, đo RTF và WER bằng Whisper (số trong kết quả
Whisper được chuẩn hoá lại trước khi so sánh).

## Dữ liệu local

- `data/voices.json`: thư viện voice chính.
- `data/voice-assets/`: file MP3/audio tham chiếu voice clone; preview cũng đọc trực tiếp từ đây.
- `data/voice-prompts/`: prompt clone đã chuẩn bị.
- `data/outputs/`: WAV được tạo bởi OmniVoice.
- `data/history.json`: lịch sử tạo voice.
- `data/pronunciations.json`: quy tắc phát âm.

Voice upload mới được đưa vào kho theo SHA-256. Nếu cùng một file được dùng cho
nhiều hồ sơ hoặc mục đích, các record cùng trỏ đến một file vật lý thay vì nhân
bản MP3. Server giữ cache `voices.json` trong RAM và chỉ đọc lại khi file thực sự
thay đổi, tránh parse toàn bộ thư viện ở mỗi lần chọn hoặc tạo voice.

Để kiểm tra trùng lặp và rút gọn metadata mà không thay đổi dữ liệu, chạy:

```bash
node scripts/optimize-voice-library.mjs
```

Để áp dụng và đồng thời chuẩn hoá MP3 voice về mono 24 kHz, 48 kbps (prompt `.pt`
được giữ nguyên), chạy `node scripts/optimize-voice-library.mjs --apply --transcode`.
Script chỉ thay file khi bản mới nhỏ hơn, kiểm tra duration trước khi thay, dùng
chung asset trùng SHA-256 và sao lưu `voices.json` ra thư mục `VoiceNgon-backups`
nằm cạnh source.

Không đưa `.env` hoặc khóa API vào git, screenshot hay file bàn giao. Bản sao này
chỉ dùng `.env.example`.

## Runtime

Không cài, không khởi động và không dùng LLM offline local.

Runtime local chỉ theo dõi:

- OmniVoice voice synthesis.
- Web UI và Local API.

## API voice-only

- `GET /api/health`: trạng thái API và OmniVoice.
- `GET /api/voices`: tìm voice preset/clone.
- `POST /api/voices/clone`: lưu voice clone local bằng multipart form.
- `PATCH /api/voices/:id`: chỉnh hồ sơ voice.
- `PATCH /api/voices/:id/favorite`: bật/tắt yêu thích.
- `DELETE /api/voices/:id` và `DELETE /api/voices`: xoá voice.
- `GET|POST|PATCH|DELETE /api/pronunciations...`: quản lý quy tắc phát âm.
- `POST /api/synthesize`: tạo một WAV hoặc ghép nhiều speaker.
- `POST /api/synthesize/variants`: tạo 1, 2 hoặc 4 biến thể để so sánh bằng `variantCount`.
- `POST /api/subtitles/render`: dựng lại cue từ timestamp Whisper đã có khi đổi cài đặt preview.
- `GET|DELETE /api/history...`: đọc và xoá lịch sử voice.
- `GET /api/agent/manifest` và `POST /api/agent/rpc`: Agent voice-only.

Khi văn bản dài, VoiceNgon không gửi toàn bộ nội dung vào một lần gọi OmniVoice. Server
tự động chia tối đa 2.500 ký tự mỗi lần, ưu tiên cuối đoạn/cuối câu, rồi ghép các WAV con
với một khoảng lặng ngắn để chuyển tiếp tự nhiên. Có thể chỉnh các giá trị này trong
`.env` bằng `SPEECH_MAX_CHUNK_CHARACTERS`, `SPEECH_CHUNK_PAUSE_MS`,
`SPEECH_PARAGRAPH_PAUSE_MS` và `SPEECH_CLAUSE_PAUSE_MS`; tổng văn bản của một job vẫn
giới hạn 10.000 ký tự.

Các route `/api/transcriptions`, `/api/audio/music`, `/api/audio/sound-effects`
và các route draft tương ứng không tồn tại trong phiên bản này.

## Đóng gói app tự chạy

Electron packaged tự khởi động Local API và lưu dữ liệu người dùng tại thư mục
user-data của hệ điều hành. Bản phát hành macOS arm64 đóng gói sẵn Electron,
runtime Whisper, runtime Python/MLX-Audio, model OmniVoice BF16 và thư viện voice
mẫu; máy người dùng không cần cài thêm Python, package MLX hay model bên ngoài.
Electron đặt kích thước cửa sổ tối thiểu là 1280×800 px để editor, Settings,
trạng thái runtime, bộ đếm ký tự và các nút tạo voice luôn có đủ không gian.

DMG hiện chỉ build cho Mac Apple Silicon `darwin-arm64` (M1 trở lên):

```bash
npm run package:mac
```

`npm run package:mac` chạy full smoke test cho cả Whisper và OmniVoice trước khi tạo
`release/VoiceNgon-<version>-arm64.dmg`. `npm run verify:runtime -- --full` kiểm tra
runtime, model và checksum resource; dữ liệu seed bao gồm voice mẫu, voice-assets,
voice-prompts và thư viện phát âm.

Resource của bản phát hành được mô tả trong `assets/resource-manifest.json` với
version, target, kích thước và SHA-256 cho từng file. Khi app packaged phát hiện
resource critical thiếu hoặc hỏng, engine không khởi động nửa chừng; app thử
repair từ bundle local hoặc mirror HTTP nếu được cấu hình, ghi vào overlay của
user-data, xác minh lại rồi mới chạy. API `GET /api/resources` và
`POST /api/resources/repair` dùng để quan sát hoặc yêu cầu repair thủ công.

OmniVoice MLX chạy ở sidecar process riêng và tự restart có backoff khi worker crash;
Whisper cũng chạy qua process con riêng cho từng job. Profile phần cứng được
nhận diện lúc chạy để xác nhận Metal/Apple Silicon và chọn số thread Whisper phù hợp.
Các cơ chế
này không thay thế việc ký/notarize installer hoặc việc kiểm thử native trên
từng hệ điều hành trước khi phát hành thương mại.

Gói hiện tại có cả thư viện voice đang lưu trong `data/voice-assets` và
`data/voice-prompts` để cài xong vẫn dùng được thư viện đó. Preview dùng lại đúng
file audio tham chiếu, không tạo thêm bản WAV trung gian.
Đây là dữ liệu lớn riêng với model: trước khi phát hành nên giữ đúng số voice cần dùng,
không đưa `data/outputs`, history hoặc khóa API vào gói.

## Phụ đề

Khi bật `Create with voice` trong sidebar phải, VoiceNgon tạo WAV bằng OmniVoice
trước, chạy Whisper local trên WAV đó, rồi căn timestamp vào đúng văn bản gốc.
Nếu tắt, quy trình chỉ tạo WAV nên không phải chờ Whisper. Một batch 4 voice sẽ
nhận một bộ timestamp riêng cho từng WAV để tải đúng bản đang chọn.
