"""Offline BGE-M3 encoder. No model code, persistent caches or network calls."""
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer


def encode(directory, texts):
    tok = Tokenizer.from_file(str(directory / "tokenizer.json"))
    tok.no_padding()
    tok.no_truncation()
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 3
    opts.inter_op_num_threads = 1
    ort.disable_telemetry_events()
    session = ort.InferenceSession(str(directory / "model_int8.onnx"), sess_options=opts,
                                   providers=["CPUExecutionProvider"])
    result = []
    for text in texts:
        ids = tok.encode(text).ids
        # Parts are normally at most 420 characters. Never silently clip a sentence.
        if not 2 < len(ids) <= 2048:
            raise ValueError("BGE-M3 输入无有效分词或超过本地预算，请检查该片段")
        tokens = np.array([ids], dtype=np.int64)
        values = session.run(["last_hidden_state"], {
            "input_ids": tokens, "attention_mask": np.ones_like(tokens)
        })[0]
        vec = values[0, 0].astype(np.float32)
        norm = np.linalg.norm(vec)
        if len(vec) != 1024 or not np.isfinite(norm) or norm == 0:
            raise ValueError("BGE-M3 输出无效")
        result.append((vec / norm).tolist())
    return result


if __name__ == "__main__":
    json.dump(encode(Path(sys.argv[1]), json.load(sys.stdin)["texts"]), sys.stdout, allow_nan=False)
