// Copyright 2026 GCSA
#ifndef GCSA_MOBILE_TORRENT_H
#define GCSA_MOBILE_TORRENT_H
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// 只接收应用传入的私有根目录。所有操作应在工作队列执行，调用者释放 UTF-8 JSON。
char* aegis_bt_preview(const uint8_t* data, size_t length, const char* magnet);
char* aegis_bt_start(const uint8_t* data, size_t length, const char* magnet,
                     const char* root, const char* selected, bool dht, bool pex,
                     int32_t down_kib, int32_t up_kib, uint64_t max_bytes);
char* aegis_bt_task(const char* id, const char* action);
void aegis_bt_free(char* value);

#ifdef __cplusplus
}
#endif

#endif  // GCSA_MOBILE_TORRENT_H
