# VoiceNgon

Link Google Drive, bản dmg có kèm theo 8526 giọng mẫu sẵn: https://drive.google.com/file/d/1cDdn7IrdGB-Hha05o5ytidVUEHFRJS6o/view?usp=sharing

Tạo giọng nói AI ngay trên máy Mac của bạn. Miễn phí, mã nguồn mở, không cần API key,
không giới hạn số ký tự mỗi tháng. Văn bản và giọng nói không rời khỏi máy.

VoiceNgon dùng [OmniVoice](https://github.com/k2-fsa/OmniVoice) chạy bằng MLX trên GPU của
chip Apple Silicon.

## Có gì

- Chuyển văn bản thành giọng nói, tối đa 10.000 ký tự mỗi lần.
- Clone giọng từ một đoạn ghi âm khoảng 3–10 giây kèm lời thoại chính xác.
- Tạo 1, 2 hoặc 4 phiên bản cùng lúc để chọn bản hay nhất.
- Kịch bản nhiều người nói, mỗi người một giọng.
- Tự đọc đúng số, ngày giờ, tiền và viết tắt tiếng Việt; có thư viện quy tắc phát âm riêng.
- Xuất phụ đề SRT, VTT, TXT, JSON khớp với giọng đọc.
- REST API và JSON-RPC để nối với công cụ khác.

Trên MacBook M5 Pro 48 GB, 50 giây audio mất khoảng 8–9 giây để tạo. Máy khác sẽ nhanh
chậm khác nhau.

## Yêu cầu

- Mac chip Apple Silicon (M1 trở lên). Không chạy trên Mac Intel, Windows hay Linux.
- Node.js 22.12 trở lên.
- Python 3.12.
- Khoảng 6 GB ổ đĩa trống cho thư viện và model.

Nếu dùng [Homebrew](https://brew.sh): `brew install node python@3.12 git`

## Cài đặt

```bash
git clone https://github.com/khanhvibecoding-hub/VoiceNgon.git
cd VoiceNgon

npm install

python3.12 -m venv .venv
.venv/bin/python -m pip install -r python/requirements.txt

cp .env.example .env
npm run dev
```

Cửa sổ VoiceNgon sẽ tự mở. Nếu không, vào http://127.0.0.1:5173/app/text-to-speech.

Lần đầu chạy, app tự tải model giọng nói. Lần đầu tạo phụ đề, app tải thêm model Whisper
(khoảng 1,5 GB). Mỗi lần tải có thể mất vài phút hoặc lâu hơn tuỳ mạng; những lần sau dùng
lại bản đã tải.

## Tạo giọng đầu tiên

Kho này **không kèm giọng mẫu**, nên danh sách giọng ban đầu sẽ trống.

1. Ghi âm giọng của bạn 3–10 giây, ở nơi yên tĩnh, chỉ một người nói.
2. Vào **Voice Library** và tạo giọng clone.
3. Tải file lên, nhập chính xác từng chữ đã nói trong đoạn ghi âm, rồi điền hồ sơ giọng.
4. Quay lại **Text to Speech**, chọn giọng và tạo.

Bản ghi âm càng sạch và lời thoại càng khớp thì giọng càng giống.

## Lỗi thường gặp

| Hiện tượng | Cách xử lý |
|---|---|
| Danh sách giọng trống | Bình thường, hãy clone giọng đầu tiên theo hướng dẫn trên. |
| Chờ rất lâu ở lần chạy đầu | App đang tải model. Xem tiến trình trong cửa sổ Terminal. |
| Báo cổng 8787 hoặc 5173 đang bận | Đổi `PORT` hoặc `WEB_PORT` trong file `.env`. |
| Không tạo được phụ đề | Kiểm tra `.env` có `WHISPER_REQUIRE_BUNDLED=false`, rồi cài lại `python/requirements.txt`. |

Vẫn lỗi? Mở [Issue](https://github.com/khanhvibecoding-hub/VoiceNgon/issues), kèm đời máy,
phiên bản macOS và nội dung lỗi trong Terminal.

## Dùng có trách nhiệm

Chỉ clone giọng của chính bạn hoặc của người đã đồng ý. Không dùng để giả mạo, lừa đảo hay
mạo danh người khác.

## Tài liệu và giấy phép

- [Tài liệu kỹ thuật](docs/KY-THUAT.md): cấu hình, API, đóng gói app.
- Mã nguồn VoiceNgon theo [giấy phép MIT](LICENSE). Model và thư viện đi kèm có giấy phép
  riêng, xem [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
