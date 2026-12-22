# Third-party notices

VoiceNgon dùng [OmniVoice](https://github.com/k2-fsa/OmniVoice) qua MLX-Audio và
checkpoint `mlx-community/OmniVoice-bf16` trên Apple Silicon. OmniVoice và
checkpoint MLX tuân theo Apache License 2.0 và metadata license upstream.

VoiceNgon cũng phân phối runtime Whisper local đã build sẵn trong
`vendor/whisper/`. Runtime này dùng [faster-whisper](https://github.com/SYSTRAN/faster-whisper)
(MIT), [CTranslate2](https://github.com/OpenNMT/CTranslate2) (MIT), PyAV
(BSD-3-Clause), tokenizers (Apache-2.0) và các dependency license tương ứng
được giữ trong các thư mục `*.dist-info` của runtime. Checkpoint multilingual
`large-v3-turbo` được lấy từ [mobiuslabsgmbh/faster-whisper-large-v3-turbo](https://huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo)
(bản CTranslate2 của OpenAI Whisper large-v3-turbo, MIT). Bản phát hành nên giữ
nguyên các notice này cùng runtime bundled.

Engine giọng nói dùng MLX, MLX-Audio, NumPy, Hugging Face Hub, safetensors và
Higgs Audio Tokenizer cùng các license tương ứng trong metadata hoặc license
upstream. Target được hỗ trợ là Apple Silicon (`darwin-arm64`).

Việc clone hoặc mô phỏng giọng nói phải có sự đồng ý của người sở hữu giọng và
tuân thủ pháp luật hiện hành. Không dùng app cho giả mạo, lừa đảo hoặc mạo danh.
