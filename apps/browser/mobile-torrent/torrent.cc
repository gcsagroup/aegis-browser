// Copyright 2026 GCSA
#include "aegis_torrent.h"

#include <algorithm>
#include <charconv>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <random>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <unordered_map>
#include <vector>

#include <sys/stat.h>
#include <sys/statvfs.h>
#include <unistd.h>

#include <boost/json/src.hpp>
#include <libtorrent/add_torrent_params.hpp>
#include <libtorrent/aux_/utf8.hpp>
#include <libtorrent/bdecode.hpp>
#include <libtorrent/extensions/smart_ban.hpp>
#include <libtorrent/extensions/ut_metadata.hpp>
#include <libtorrent/extensions/ut_pex.hpp>
#include <libtorrent/load_torrent.hpp>
#include <libtorrent/magnet_uri.hpp>
#include <libtorrent/session.hpp>
#include <libtorrent/session_params.hpp>
#include <libtorrent/settings_pack.hpp>
#include <libtorrent/torrent_info.hpp>
#include <libtorrent/torrent_status.hpp>

namespace {
namespace lt = libtorrent;
namespace json = boost::json;
using Object = json::object;
using Array = json::array;
using Settings = lt::settings_pack;
using namespace std::chrono_literals;

constexpr size_t kMetadataLimit = 4 * 1024 * 1024;
constexpr int kMaxFiles = 2048;
constexpr uint64_t kMaxBytes = uint64_t{2} << 40;
constexpr int kMaxDepth = 32;

struct Failure {
  const char* message;
};

void Require(bool condition, const char* message) {
  if (!condition) throw Failure{message};
}

template<class F>
char* Reply(F operation) noexcept {
  try {
    Object result = operation();
    result["ok"] = true;
    return strdup(json::serialize(result).c_str());
  } catch (Failure e) {
    // 只将固定错误码交给上层，避免泄露源 URI、绝对路径或 tracker 令牌。
    char text[128];
    std::snprintf(text, sizeof(text), R"({"ok":false,"error":"%s"})", e.message);
    return strdup(text);
  } catch (...) {
    return strdup(R"({"ok":false,"error":"engine_failure"})");
  }
}

// 在 libtorrent 规范化前检查原始字段，避免把越界路径静默改成普通文件名。
void Component(std::string_view text) {
  Require(!text.empty() && text.size() <= 255 && text != "." && text != "..",
          "unsafe_path");
  while (!text.empty()) {
    const auto [point, width] = lt::aux::parse_utf8_codepoint(text);
    Require(width > 0 && static_cast<size_t>(width) <= text.size() &&
                point >= 32 && point != '/' && point != 92 && point != 127 &&
                point != ':' && !(point >= 0x202a && point <= 0x202e) &&
                !(point >= 0x2066 && point <= 0x2069),
            "unsafe_path");
    text.remove_prefix(width);
  }
}

void CheckTree(const lt::bdecode_node& node, int depth) {
  Require(depth <= kMaxDepth && node.type() == lt::bdecode_node::dict_t, "unsafe_path");
  for (int i = 0; i < node.dict_size(); ++i) {
    const auto [name, child] = node.dict_at(i);
    if (name.empty()) {
      Require(child.type() == lt::bdecode_node::dict_t &&
                  !child.dict_find("symlink path"), "unsafe_path");
    } else {
      Component(name);
      CheckTree(child, depth + 1);
    }
  }
}

void CheckInfo(const lt::torrent_info& info) {
  const auto raw = info.info_section();
  Require(raw.size() > 0 && raw.size() <= kMetadataLimit &&
              info.num_files() > 0 && info.num_files() <= kMaxFiles &&
              info.total_size() >= 0 && uint64_t(info.total_size()) <= kMaxBytes &&
              info.num_pieces() <= 1048576, "metadata_limit");
  lt::error_code ec;
  const auto root = lt::bdecode(raw, ec, nullptr, 40, 200000);
  Require(!ec && root.type() == lt::bdecode_node::dict_t && !root.dict_find("symlink path"),
          "invalid_torrent");
  Component(root.dict_find_string_value("name"));
  if (root.dict_find("name.utf-8")) Component(root.dict_find_string_value("name.utf-8"));
  if (auto tree = root.dict_find("file tree")) CheckTree(tree, 0);
  if (auto list = root.dict_find("files")) {
    Require(list.type() == lt::bdecode_node::list_t && list.list_size() <= kMaxFiles,
            "metadata_limit");
    for (int i = 0; i < list.list_size(); ++i) {
      auto file = list.list_at(i);
      Require(file.type() == lt::bdecode_node::dict_t && !file.dict_find("symlink path"),
              "unsafe_path");
      for (auto key : {"path", "path.utf-8"}) {
        auto path = file.dict_find(key);
        if (!path && std::string_view(key) == "path.utf-8") continue;
        Require(path.type() == lt::bdecode_node::list_t && path.list_size() > 0 &&
                    path.list_size() <= kMaxDepth, "unsafe_path");
        for (int j = 0; j < path.list_size(); ++j) Component(path.list_string_value_at(j));
      }
    }
  }
}

struct Preview {
  std::string name;
  uint64_t bytes = 0;
  Array files;
  std::vector<lt::download_priority_t> priority;
};

std::set<int> Selection(std::string_view value, int count) {
  std::set<int> out;
  if (value.empty()) return out;
  for (;;) {
    const auto end = value.find(',');
    const auto part = value.substr(0, end);
    int i = -1;
    const auto parsed = std::from_chars(part.data(), part.data() + part.size(), i);
    Require(parsed.ec == std::errc{} && parsed.ptr == part.data() + part.size() &&
                i >= 0 && i < count && out.insert(i).second, "invalid_selection");
    if (end == std::string_view::npos) return out;
    value.remove_prefix(end + 1);
  }
}

Preview Inspect(const lt::torrent_info& info, std::string_view selected) {
  CheckInfo(info);
  Preview out;
  out.name = info.name();
  Component(out.name);
  const auto selection = Selection(selected, info.num_files());
  const auto& files = info.layout();
  std::set<std::string> paths;
  for (int i = 0; i < info.num_files(); ++i) {
    const lt::file_index_t index{i};
    const auto path = files.file_path(index);
    Require(!files.file_absolute_path(index) && path.size() <= 1024 &&
                !(files.file_flags(index) & lt::file_storage::flag_symlink) &&
                files.file_size(index) >= 0, "unsafe_path");
    std::string_view rest(path);
    for (;;) {
      const auto pos = rest.find('/');
      Component(rest.substr(0, pos));
      if (pos == std::string_view::npos) break;
      rest.remove_prefix(pos + 1);
    }
    const bool pad = files.pad_file_at(index);
    Require(!pad || !selection.count(i), "invalid_selection");
    const bool take = !pad && (selection.empty() || selection.count(i));
    out.priority.push_back(take ? lt::default_priority : lt::dont_download);
    if (!pad) Require(paths.insert(path).second, "unsafe_path");
    if (!take) continue;
    out.files.push_back({{"index", i}, {"path", path}, {"size", files.file_size(index)}});
    out.bytes += static_cast<uint64_t>(files.file_size(index));
  }
  Require(!out.files.empty(), "invalid_selection");
  return out;
}

lt::add_torrent_params Parse(const uint8_t* data, size_t size, const char* uri) {
  const std::string_view link(uri ? uri : "");
  Require((size != 0) != !link.empty(), "invalid_source");
  lt::error_code ec;
  lt::add_torrent_params p;
  if (size) {
    Require(data && size <= kMetadataLimit, "metadata_limit");
    lt::load_torrent_limits limits;
    limits.max_buffer_size = kMetadataLimit;
    limits.max_pieces = 1048576;
    limits.max_decode_depth = 40;
    limits.max_decode_tokens = 200000;
    limits.max_duplicate_filenames = 32;
    limits.max_directory_depth = kMaxDepth;
    p = lt::load_torrent_buffer({reinterpret_cast<const char*>(data), static_cast<ptrdiff_t>(size)}, ec, limits);
    Require(!ec && p.ti, "invalid_torrent");
  } else {
    Require(link.size() <= 16384 && link.substr(0, 8) == "magnet:?", "invalid_magnet");
    p = lt::parse_magnet_uri(link, ec);
    Require(!ec && (p.info_hashes.has_v1() || p.info_hashes.has_v2()), "invalid_magnet");
    if (!p.name.empty()) Component(p.name);
    else p.name = "Magnet";
  }
  Require(p.trackers.size() <= 128, "metadata_limit");
  // 不接受来源指定的直连节点、HTTP 旁路下载和自定义 DHT 引导。
  p.peers.clear();
  p.url_seeds.clear();
  p.dht_nodes.clear();
  p.file_priorities.clear();
  return p;
}

void CheckSpace(const std::string& path, uint64_t size, uint64_t limit) {
  Require(!limit || size <= limit, "size_limit");
  struct statvfs disk{};
  Require(statvfs(path.c_str(), &disk) == 0 && disk.f_frsize > 0 &&
              disk.f_bavail >= (size + (16 << 20)) / disk.f_frsize + 1, "disk_space");
}

std::string NewID() {
  std::random_device source;
  std::string id;
  for (int i = 0; i < 4; ++i) {
    auto n = source();
    for (int j = 0; j < 8; ++j, n >>= 4) id += "0123456789abcdef"[n & 15];
  }
  return id;
}

int Rate(int32_t kib) {
  Require(kib >= 0, "invalid_limit");
  return static_cast<int>(std::min<int64_t>(int64_t(kib) * 1024, INT32_MAX));
}

struct Task {
  std::string id, path;
  Preview preview;
  uint64_t limit = 0;
  std::unique_ptr<lt::session> session;
  lt::torrent_handle handle;
  bool metadata = false, paused = false, finished = false, dht = false;
  std::string error;
  int64_t completed = 0;
  int down = 0, up = 0, peers = 0, seeds = 0;
  bool checking = false;
  std::chrono::steady_clock::time_point resume_check{}, reconnect_until{};

  void SetReconnectInterval(int seconds) {
    Settings network;
    network.set_int(Settings::min_reconnect_time, seconds);
    session->apply_settings(network);
  }

  void Stop() {
    handle = {};
    // 每个任务有独立会话。等待所有写入和网络线程退出后才允许导出、清理。
    session.reset();
    down = up = peers = seeds = 0;
  }

  void Update() {
    if (!session || paused) return;
    auto s = handle.status();
    Require(!s.errc, "transfer_error");
    // 立即暂停可能中断首次节点发现。只在恢复后仍无元数据、也没有节点时
    // 请求一次重新通告。遵守 Tracker 给出的最小间隔，不另开发现通道。
    const auto now = std::chrono::steady_clock::now();
    if (resume_check != std::chrono::steady_clock::time_point{} && now >= resume_check) {
      resume_check = {};
      if (metadata && !s.has_metadata && s.num_peers == 0) {
        handle.force_reannounce();
        // 暂停可能已经断开唯一节点。只在恢复后的元数据阶段短暂缩短
        // 节点重连等待，保留失败退避。不会改变 Tracker 的通告间隔。
        SetReconnectInterval(10);
        reconnect_until = now + 30s;
      }
    }
    if (reconnect_until != std::chrono::steady_clock::time_point{} &&
        (s.has_metadata || now >= reconnect_until)) {
      SetReconnectInterval(lt::default_settings().get_int(Settings::min_reconnect_time));
      reconnect_until = {};
    }
    if (metadata && s.has_metadata) {
      auto info = handle.torrent_file();
      Require(info != nullptr, "invalid_torrent");
      auto verified = Inspect(*info, {});
      CheckSpace(path, verified.bytes, limit);
      preview = std::move(verified);
      // 磁力任务只收元数据。所有文件及配额通过后才允许请求正文。
      handle.unset_flags(lt::torrent_flags::upload_mode);
      metadata = false;
      return;
    }
    completed = std::max<int64_t>(s.total_wanted_done, 0);
    down = s.download_payload_rate;
    up = s.upload_payload_rate;
    peers = s.num_peers;
    seeds = s.num_seeds;
    checking = s.state == lt::torrent_status::checking_files ||
               s.state == lt::torrent_status::checking_resume_data;
    if (!metadata && !checking && (s.is_finished || s.is_seeding) &&
        uint64_t(completed) >= preview.bytes) {
      handle.pause();
      Stop();
      finished = true;
    }
  }

  Object State() const {
    const char* state = !error.empty() ? "error" : finished ? "finished" :
        paused ? "paused" : metadata ? "metadata" : checking ? "checking" : "downloading";
    return {{"id", id}, {"name", preview.name}, {"state", state}, {"totalBytes", preview.bytes},
            {"completedBytes", completed}, {"downloadRate", down}, {"uploadRate", up},
            {"peers", peers}, {"seeds", seeds}, {"paused", paused}, {"finished", finished},
            {"files", finished ? preview.files : Array{}}, {"error", error}};
  }
};

// 监视器不依赖界面刷新。切到后台、关闭页面或疏于轮询时也不能一直做种。
struct Registry {
  std::mutex mutex;
  std::unordered_map<std::string, Task> tasks;
  bool done = false;
  std::condition_variable wake;
  std::thread monitor;

  Registry() : monitor([this]() {
    std::unique_lock guard(mutex);
    while (!done) {
      wake.wait(guard, [this]() {
        return done || std::any_of(tasks.begin(), tasks.end(), [](const auto& item) {
          return item.second.session && !item.second.paused;
        });
      });
      if (wake.wait_for(guard, 200ms, [this]() { return done; })) break;
      for (auto& [id, task] : tasks) {
        try {
          task.Update();
        } catch (Failure e) {
          task.error = e.message;
          task.Stop();
        } catch (...) {
          task.error = "transfer_error";
          task.Stop();
        }
      }
    }
  }) {}

  ~Registry() {
    { std::lock_guard guard(mutex); done = true; }
    wake.notify_one();
    monitor.join();
  }
};

Registry& Tasks() {
  static Registry registry;
  return registry;
}

}  // namespace

extern "C" char* aegis_bt_preview(const uint8_t* data, size_t size, const char* uri) {
  return Reply([&]() -> Object {
    auto p = Parse(data, size, uri);
    auto v = p.ti ? Inspect(*p.ti, {}) : Preview{p.name};
    auto hashes = p.ti ? p.ti->info_hashes() : p.info_hashes;
    return {{"name", v.name}, {"totalBytes", v.bytes}, {"files", std::move(v.files)},
            {"hasV1", hashes.has_v1()}, {"hasV2", hashes.has_v2()}, {"trackerCount", p.trackers.size()}};
  });
}

extern "C" char* aegis_bt_start(const uint8_t* data, size_t size, const char* uri,
                               const char* root, const char* selected, bool dht, bool pex,
                               int32_t down, int32_t up, uint64_t max_bytes) {
  return Reply([&]() -> Object {
    auto p = Parse(data, size, uri);
    Require(selected && root && root[0] == '/', "invalid_directory");
    struct stat folder{};
    Require(lstat(root, &folder) == 0 && S_ISDIR(folder.st_mode) &&
                folder.st_uid == getuid(), "invalid_directory");
    Task task;
    task.id = NewID();
    task.path = std::string(root) + "/" + task.id;
    task.limit = max_bytes;
    task.dht = dht;
    task.metadata = !p.ti;
    task.preview = p.ti ? Inspect(*p.ti, selected) : Preview{p.name};
    Require(!task.metadata || !*selected, "invalid_selection");
    CheckSpace(root, task.preview.bytes, max_bytes);
    p.flags &= ~(lt::torrent_flags::paused | lt::torrent_flags::auto_managed);
    if (task.metadata) p.flags |= lt::torrent_flags::upload_mode;
    else p.file_priorities = task.preview.priority;
    p.save_path = task.path;
    p.extensions.push_back(&lt::create_ut_metadata_plugin);
    p.extensions.push_back(&lt::create_smart_ban_plugin);
    if (pex) p.extensions.push_back(&lt::create_ut_pex_plugin);

    auto settings = lt::min_memory_usage();
    settings.set_str(Settings::user_agent, "Aegis/libtorrent");
    settings.set_str(Settings::listen_interfaces, "0.0.0.0:0,[::]:0");
    settings.set_bool(Settings::enable_incoming_tcp, false);
    settings.set_bool(Settings::enable_incoming_utp, false);
    settings.set_bool(Settings::enable_upnp, false);
    settings.set_bool(Settings::enable_natpmp, false);
    settings.set_bool(Settings::enable_lsd, false);
    settings.set_bool(Settings::ssrf_mitigation, true);
    settings.set_bool(Settings::enable_dht, dht);
    if (!dht) settings.set_str(Settings::dht_bootstrap_nodes, "");
    settings.set_int(Settings::max_metadata_size, kMetadataLimit);
    settings.set_int(Settings::stop_tracker_timeout, 1);
    settings.set_int(Settings::connections_limit, 50);
    settings.set_int(Settings::download_rate_limit, Rate(down));
    settings.set_int(Settings::upload_rate_limit, Rate(up));
    settings.set_int(Settings::active_seeds, 0);
    auto& registry = Tasks();
    std::lock_guard guard(registry.mutex);
    Require(registry.tasks.size() < 64 &&
                std::count_if(registry.tasks.begin(), registry.tasks.end(),
                    [](const auto& item) { return bool(item.second.session); }) < 3, "task_limit");
    Require(mkdir(task.path.c_str(), 0700) == 0, "invalid_directory");
    try {
      lt::session_params params(std::move(settings), std::vector<std::shared_ptr<lt::plugin>>{});
      task.session = std::make_unique<lt::session>(std::move(params));
      lt::error_code ec;
      task.handle = task.session->add_torrent(std::move(p), ec);
      Require(!ec && task.handle.is_valid(), "start_failed");
    } catch (...) {
      task.Stop();
      rmdir(task.path.c_str());
      throw;
    }
    const auto id = task.id;
    registry.tasks.emplace(id, std::move(task));
    registry.wake.notify_one();
    return {{"id", id}};
  });
}

extern "C" char* aegis_bt_task(const char* id, const char* action) {
  return Reply([&]() -> Object {
    auto& registry = Tasks();
    std::lock_guard guard(registry.mutex);
    auto it = registry.tasks.find(id ? id : "");
    Require(it != registry.tasks.end(), "task_not_found");
    Task& task = it->second;
    std::string_view op(action ? action : "");
    if (op == "remove") {
      task.Stop();
      registry.tasks.erase(it);
      return {};
    }
    if (op == "pause" || op == "resume") {
      if (task.session && task.paused != (op == "pause")) {
        task.paused = op == "pause";
        task.resume_check = {};
        if (task.dht) {
          Settings network;
          network.set_bool(Settings::enable_dht, !task.paused);
          task.session->apply_settings(network);
        }
        if (task.paused) {
          task.session->pause();
          task.down = task.up = task.peers = task.seeds = 0;
        } else {
          task.session->resume();
          if (task.metadata) {
            task.resume_check = std::chrono::steady_clock::now() + 2s;
          }
          registry.wake.notify_one();
        }
      }
    } else {
      Require(op == "status", "invalid_action");
    }
    return task.State();
  });
}

extern "C" void aegis_bt_free(char* value) { std::free(value); }
