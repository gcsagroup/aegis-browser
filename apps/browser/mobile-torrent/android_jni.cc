// Copyright 2026 GCSA
#include "aegis_torrent.h"

#include <jni.h>
#include <cstring>
#include <memory>
#include <string>

namespace {
// 使用标准 UTF-8 字节串，避免 JNI 的 modified UTF-8 损坏补充平面字符。
std::string Bytes(JNIEnv* env, jbyteArray input, int limit) {
  if (!input) return {};
  const auto length = env->GetArrayLength(input);
  if (length > limit) throw "size";
  std::string bytes(length, 0);
  if (length) env->GetByteArrayRegion(input, 0, length, reinterpret_cast<jbyte*>(bytes.data()));
  return bytes;
}

std::string Text(JNIEnv* env, jbyteArray input) {
  auto value = Bytes(env, input, 16384);
  if (value.find(char{0}) != std::string::npos) throw "text";
  return value;
}
}  // namespace

extern "C" JNIEXPORT jbyteArray JNICALL
Java_org_chromium_chrome_browser_download_AegisTorrentEngine_runNative(
    JNIEnv* env, jclass, jint op, jbyteArray data, jbyteArray magnet,
    jbyteArray path, jbyteArray option, jboolean dht, jboolean pex,
    jint down, jint up, jlong max_bytes) {
  std::unique_ptr<char, decltype(&aegis_bt_free)> result(nullptr, aegis_bt_free);
  try {
    const auto bytes = Bytes(env, data, 4 << 20);
    const auto uri = Text(env, magnet);
    const auto root = Text(env, path);
    const auto selected = Text(env, option);
    const auto* binary = reinterpret_cast<const uint8_t*>(bytes.data());
    if (env->ExceptionCheck()) return nullptr;
    if (op == 0) {
      result.reset(aegis_bt_preview(binary, bytes.size(), uri.c_str()));
    } else if (op == 1 && max_bytes >= 0) {
      result.reset(aegis_bt_start(binary, bytes.size(), uri.c_str(), root.c_str(),
                                  selected.c_str(), dht, pex, down, up, max_bytes));
    } else if (op == 2) {
      result.reset(aegis_bt_task(root.c_str(), selected.c_str()));
    }
  } catch (...) {
    return nullptr;
  }
  if (!result) return nullptr;
  const auto length = static_cast<jsize>(std::strlen(result.get()));
  auto out = env->NewByteArray(length);
  if (out) env->SetByteArrayRegion(out, 0, length, reinterpret_cast<const jbyte*>(result.get()));
  return out;
}
