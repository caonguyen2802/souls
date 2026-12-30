# Research: Cave of Abyss (Abyss Cave) — flow, models, capture path

Nguồn: `/Users/NguyenCao/souls/out/dump.cs` (Il2CppDumper, gọi là **dump 4.6**) + `stringliteral.json`.
Mọi offset ghi kèm dòng dump — **re-verify khi dump 4.8 xong**.

---

## 0. Tóm tắt flow

Abyss Cave gồm 2 phần đan xen, cùng nằm dưới endpoint `/dungeon/abyss_cave/`:

| Endpoint (stringliteral) | Wrapper C# (ProtoParserHandler) | Request proto | Ý nghĩa |
|---|---|---|---|
| `/dungeon/abyss_cave/explore.php` | `AbyssCaveExplore(int multiple, Action<int,int,int>, Action)` — dump 18143 | `CaveExplorePostData` — **rỗng** (dump 125141) | **ĐÀO HANG** (mỗi lượt 1 đuốc) |
| `/dungeon/abyss_cave/exploration/dispatch.php` | `ExplorationDispatch(long[] list_1, int[][] list_2, long[][] list_3, cb)` — dump 18272 | `ExplorationInfoPostData{ explorationInfo: RepeatedField<ExplorationRequest> }` (dump 124349/124476/124614) | Phái hero đi nhiệm vụ khám phá (exploration mission) |
| `/dungeon/abyss_cave/exploration/get_reward.php` | `ExplorationGetReward(cb)` — dump 18278 | `CaveGetRewardPostData{ userId:ulong, serverId:int }` (dump 124883) | Nhận reward nhiệm vụ |
| `/dungeon/abyss_cave/exploration/mission_reset.php` | `ExplorationMissionReset(cb)` — dump 18275 | `CaveResetPostData{}` — rỗng (dump 125023) | Reset nhiệm vụ |
| `/dungeon/abyss_cave/exploration/mission_skip.php` | `ExplorationMissionSkip(long mst_exploration_mission_id, cb)` — dump 18281 | `CaveSkipPostData{ mstExplorationMissionId:long }` (dump 124754) | Skip nhiệm vụ |
| `/user/save_user_abysscave_equipment_disassemble_setting.php` | `UserSetting_AbyssCaveEquipmentDisassembleSetting(int, cb)` — dump 18392 | — | Setting auto-disassemble equip |

**LƯU Ý phân tên**: các class proto `Exploration`/`ExplorationInfo`/`ExplorationRequest` là **mission-dispatch system**, KHÔNG phải lượt đào. Lượt đào chỉ giao tiếp qua `explore.php` với body rỗng — **server là người giữ step counter của hang**, client chỉ nhận về trạng thái qua `UserDataRes`.

Mỗi response (mọi endpoint, kể cả explore.php) bọc trong `ResponseMessageBody`:
- `ResponseMessageBody.Data` (UserDataRes, field 6, `data_ // 0x28`) — dump 142351, `data_` ngay sau đó
- `NetworkHandler.UserDataRes // 0xF0` — dump 8276 (transient, sống 1 request)

---

## 1. Schema các class chính

### 1.1 `UDAbyssCaveExploration` (proto, Souls.Network.Proto) — dump **162328**

Không có class tên đúng `AbyssCaveExploration`; class chính là `UDAbyssCaveExploration` (16 refs, không phải 21):

| Field | FieldNumber | Offset | Type | Ý nghĩa |
|---|---|---|---|---|
| `_parser` | — | 0x0 | static | — |
| `_unknownFields` | — | 0x10 | | — |
| `mstExplorationLevel_` | 1 | **0x18** | int | Level khám phá (exploration level) |
| `cycleRemainTime_` | 2 | **0x1C** | int | Thời gian còn lại của cycle |
| `explorationInfo_` | 3 | **0x20** | RepeatedField\<ExplorationInfo\> | Danh sách slot nhiệm vụ |
| `refreshCount_` | 4 | **0x28** | int | Số lần refresh nhiệm vụ |

→ Đây là model **nhiệm vụ khám phá**, không có field boss/step. Field dig-state không nằm ở đây.

### 1.2 `ExplorationInfo` — dump **161973** (slot nhiệm vụ)

| Field | No | Offset | Type |
|---|---|---|---|
| `userMissionId_` | 1 | 0x18 | int |
| `missionSlotNo_` | 2 | 0x1C | int |
| `mstExplorationMissionId_` | 3 | 0x20 | int |
| `missionStatus_` | 4 | 0x24 | int (✕ nghi trạng thái done/ongoing) |
| `missionRemainTime_` | 5 | 0x28 | int |
| `vipTag_` | 6 | 0x2C | int |
| `explorationList_` | 7 | 0x30 | RepeatedField\<Exploration\> |

### 1.3 `Exploration` — dump **162166** (hero phái đi)

| Field | No | Offset | Type |
|---|---|---|---|
| `explorationIdx_` | 1 | 0x18 | int |
| `characterGrade_` | 2 | 0x1C | int |
| `characterTribeType_` | 3 | 0x20 | int |
| `userCharacterId_` | 4 | 0x28 | long |

### 1.4 `AbyssBossStatus` (proto) — dump **161791** — **ĐÂY LÀ MODEL DIG-STATE / BOSS**

ĐượcUserDataRes giữ ở `abyssInfo_` (field 37, `// 0x108` — dump 143238):

| Field | No | Offset | Type | Ý nghĩa |
|---|---|---|---|---|
| `abyssCaveChapter_` | 1 | **0x18** | int | Chương hang hiện tại |
| `abyssCaveStage_` | 2 | **0x1C** | int | **✕✕✕ STEP CỦA LƯỢT ĐÀO** — literal `AbyssCaveStageFieldNumber` (dump 161798), GM command `updateAbyssCaveStep` |
| `abyssBossStatus_` | 3 | **0x20** | int | **✕✕✕ FLAG TRẠNG THÁI BOSS** (đang gặp / đã đánh / chưa) — literal `AbyssBossStatus_` |
| `abyssBossType_` | 4 | **0x24** | int | **✕✕✕ LOẠI BOSS ĐANG ĐỐI DIỆN** (index 1-3) — literal `AbyssBossType` |
| `abyssBossTopRecord_` | 5 | **0x28** | RepeatedField\<AbyssBossTopRecord\> | Kỷ lục damage top per boss |
| `costMultiplier_` | 6 | **0x30** | int | Hệ số cost đuốc |

Class legacy `AbyssInfo` (dump **147695**) có cùng bộ field chapter/stage/status/type + `AbyssRecord` (dump 147555) — không thấy được wire vào UserDataRes; coi như bản cũ.

### 1.5 `AbyssBossTopRecord` — dump **161651**

| Field | No | Offset | Type |
|---|---|---|---|
| `bossId_` | 1 | 0x18 | int |
| `topRecord_` | 2 | 0x20 | long |

### 1.6 `UserDataRes` — dump **143155** (root của mọi response)

Các field liên quan abyss:

| Field | No | Offset | Type | dump line |
|---|---|---|---|---|
| `abyssInfo_` (AbyssBossStatus) | 37 | **0x108** | class §1.4 | 143238 |
| `abyssCaveExploration_` (UDAbyssCaveExploration) | 54 | **0x110** | class §1.1 | 143240 |

---

## 2. Ai giữ instance (path từ static → instance)

### 2.1 Path PROTO (transient — chỉ sống trong callback network)

```
ResponseMessageBody.data_ (0x28) → .abyssInfo_ (0x108, AbyssBossStatus)
                                 → .abyssCaveExploration_ (0x110, UDAbyssCaveExploration)
```
Nhưng `ResponseMessageBody` chỉ tồn tại trong `NetworkHandler.ProtoResponse // 0x40` (dump ~8235) trong lúc request đang chạy — **KHÔNG poll được**, sau callback là bị giải phóng/ghi đè.

### 2.2 Path RUNTIME PERSISTENT (poll được) — mirror của server data trong DataMgr

`DataMgr : MonoBehaviour` — dump **21561**:

```
DataMgr._instance (STATIC @0x0, dump 21563)
  └─ _dataDynamicList @0x38 (dump 21572)
       ConcurrentDictionary<string, ConcurrentDictionary<DataKey, DataDynamic>>
       key = TÊN BẢNG, gồm:
         "UD_abyss_info"                        (stringliteral)
         "UD_abyss_cave_exploration"            (stringliteral)
         "UD_abyss_cave_exploration_mission"    (stringliteral)
         "UD_abyss_cave_exploration_mission_hero" (stringliteral)
  └─ _dataDynamicCopy @0x58 (dump 21576)  ← Dictionary<string, SortedDictionary<DataKey, DataDynamic>>
       (bản COPY plain-Dictionary — DỄ ĐỌC memory hơn ConcurrentDictionary, ưu tiên dùng cho poll)
```

`DataDynamic` — dump **975752**:
```
key       @0x10 (DataKey — 5 trường long/long/long/int/int, dump 975735)
table_row @0x30
table_ver @0x34
numValues @0x38  Dictionary<string, EncValue>   (dump 975760)
strValues @0x40  Dictionary<string, string>     (dump 975761)
```
`EncValue` = struct bọc `double value // 0x0` (dump **976247**) — đọc thẳng 8 byte.

**Bảng `UD_abyss_info`** — các cột (numValues keys, suy từ stringliteral):
| Key (string) | Nghi ngờ |
|---|---|
| `abyss_cave_chapter` | chapter hiện tại (= AbyssBossStatus.abyssCaveChapter) |
| `abyss_cave_stage` | **STEP lượt đào** (= abyssCaveStage) |
| `abyss_boss_status` | **FLAG BOSS** (= abyssBossStatus) |
| `abyss_boss_type` | **BOSS INDEX** (= abyssBossType) |
| `abyss_boss_top_record{0}` | kỷ lục per boss (format arg = bossId) |
| `abyss_cave_is_chapter_up` | flag vừa lên chương |
| `abyss_cost_multiplier` | hệ số cost |
| `max_cave_stage` | mốc stage (config?) |
| `abyss_init_size` | size khởi tạo hang |

Helper đọc có sẵn (không cần gọi khi poll, chỉ để hiểu layout): `DataMgr.GetDynamicData(key, index)` / `GetDynamicList(key)` / `GetDynamicDataSize(key)` / `GetDynamicDictionary(key)` — dump ~21722-21740.

### 2.3 Path RUNTIME thứ 2 — UserData.DynamicInfo (key-value mirror, có thể trùng dữ liệu trên)

`UserData : MonoBehaviour` — dump **26663**:
```
UserData._instance (STATIC @0x0, dump 26666)
  └─ <DynamicInfo>k__BackingField @0x130 (dump 26714)  : InfoBase
       └─ Values    @0x40  Dictionary<string, EncValue>   (dump 978746)
       └─ ValueStrs @0x48  Dictionary<string, string>
       └─ ValuesInfo@0x50  Dictionary<string, InfoBase>  (nested, dump 978748)
       └─ Datas     @0x88  Dictionary<string, DataDynamic>
```
UserData có API `GetDynamicValue(string key)` / `GetDynamicIntValue` (dump ~27020-27060 vùng method). Các key snake_case (`abyss_cave_stage`...) **khả năng cao** chính là key ở đây HOẶC là cột trong DataDynamic (§2.2) — hai store này nối nhau qua `InfoBase._data/_data_name/_data_key` (dump 978744-978746). Fact chắc chắn: chuỗi key đó tồn tại trong binary và cấu trúc trên là chỗ duy nhất chứa key-string runtime. Phần nào là nguồn thật cần **xác minh runtime** (đọc thử cả 2 store, whichever non-empty).

Config tables (AbyssCaveEnemyInfo, AbyssCaveEnemylocation, AbyssCaveEnemyReward, AbyssCaveStage, AbyssCaveChapter, AbyssCaveResultItemList — stringliteral) cũng load vào `_dataDynamicList` nhưng là bảng MST (config), không đổi theo lượt đào — không cần poll, chỉ đọc 1 lần nếu cần lookup.

---

## 3. Boss

- **Chọn boss theo `abyssBossType_` (int, `AbyssBossStatus` @0x24)** — 1 int index, server quyết định khi nó spawn boss vào hang.
- 3 boss ứng 3 battle type: `EBattleType.Dungeon_AbyssCave1/2/3 = 10/11/12` (dump **977102-977104**).
- Có thêm chuỗi primal beast: `Dungeon_AbyssCavePrimalBeast1..5 = 82..86` (dump 977147-977151) + content `DungeonAbyssCavePrimalBeast = 1097` (dump 976700) — boss event riêng (`DataMgr._primalBeastHpData @0x38`, dump 21596), khác cave thường.
- Damage→level: `DataMgr.GetAbyssBossLevel(int boss_type, long damage)` — dump **21823** (init `InitAbyssBossLevelData` dump 21820); `_abyssCaveHpData @0x18` (static, dump **21588**): `Dictionary<long, Dictionary<int, long>>` (bossType → level → hp).
- **Tên boss KHÔNG nằm trong binary.** `Adul`, `Brighton of Zoltan`, boss thứ 3: grep `Adul|Zoltan|Brighton` = 0 hit cả dump.cs lẫn stringliteral.json → tên nằm trong table data (AbyssCaveEnemyInfo/AbyssCaveEnemylocation tải từ CDN) hoặc file localization, không phải trong libil2cpp. **Chưa xác định được tên boss thứ 3 từ dump này.** Cách xác định: dump bảng `AbyssCaveEnemyInfo` runtime (đọc `_dataDynamicList["AbyssCaveEnemyInfo"]`) hoặc file config trong APK.
- Mission action IDs liên quan: `BattleAbyssCave_Explore1/2 = 1041/1042`, `BattleAbyssCave_BossBattle1/2 = 1043/1044` (dump 976777-976780) — chỉ 2 action boss battle, nhưng battle type có 3 → boss thứ 3 có thể dùng chung action hoặc thêm qua enum khác.

---

## 4. Đuốc (torch)

- **Không có field tên torch/đuốc trong binary** (grep `torch` chỉ ra Prome — feature khác).
- Request đào `CaveExplorePostData` **rỗng** (dump 125141-125250: chỉ có `_unknownFields`) → số đuốc KHÔNG gửi trong proto body. Tham số duy nhất của wrapper là `AbyssCaveExplore(int multiple, ...)` — dump 18143, lambda capture `multiple // 0x10` (dump 15301, `ProtoParserHandler.<>c__DisplayClass269_0`). `multiple` khả năng là số đuốc/lượt đào nhanh (1-3), gửi dưới dạng param ngoài proto (form/query) — dump không show body build (nó nằm trong lambda), **chưa xác minh**.
- Callback kết quả: `Action<int, int, int> succeedCallBack` — 3 int trả về (nghi: kết quả step, có boss không, loại event — **chưa xác minh**, chỉ biết chữ ký).
- Chế độ auto: `EAbyssCaveAutoType { Normal=0, Auto=1, Battle_Auto=2 }` — dump **978038**; lưu vào `UserData._abyssCaveSpeedType // 0xB4` (dump 26697, property `AbyssCaveSpeedType` dump 26966, save key `savedata_AbyssCaveSpeedType_{0}`).
- Cost đuốc: `costMultiplier_` (§1.4) + literal `abyss_cost_multiplier`.

---

## 5. Response model per lượt đào (quan trọng nhất cho capture)

Server trả `ResponseMessageBody.Data = UserDataRes` (mọi response). Sau mỗi lượt đào các field bị mutate:

1. `UserDataRes.abyssInfo_ @0x108` (AbyssBossStatus):
   - `abyssCaveStage_ @0x1C` — tăng sau mỗi step đào
   - `abyssBossStatus_ @0x20` — nhảy khi gặp boss / đánh xong
   - `abyssBossType_ @0x24` — set khi boss spawn (đây là field báo **boss nào**)
   - `abyssBossTopRecord_ @0x28` — thêm record sau boss fight
2. `UserDataRes.abyssCaveExploration_ @0x110` — mission side (level, cycle remain, refreshCount)
3. Reward items: `UserDataRes` các field item chung (ngoài scope abyss).

Mirror xuống runtime: `DataMgr._dataDynamicList["UD_abyss_info"]` (numValues keys §2.2) và/hoặc `UserData.DynamicInfo.Values @0x40`. Đây là nơi poll.

---

## 6. Capture point đề xuất (POLL-DIFF 500ms, thuần read)

### Path chính (proven-style static → field walk):

```
A. DataMgr._instance            [static, class DataMgr, offset 0x0]        (dump 21563)
   └─ +0x58 _dataDynamicCopy    Dictionary<string, SortedDictionary<DataKey, DataDynamic>>  (21576)
        └─ ["UD_abyss_info"]    SortedDictionary<DataKey, DataDynamic>
             └─ mỗi row (thường 1 row duy nhất, key DataKey 0):
                  +0x38 numValues  Dictionary<string, EncValue>
                       ├─ "abyss_cave_stage"      → double @+0x0
                       ├─ "abyss_cave_chapter"    → double
                       ├─ "abyss_boss_status"     → double
                       ├─ "abyss_boss_type"       → double
                       ├─ "abyss_cost_multiplier" → double
                       ├─ "abyss_cave_is_chapter_up" → double
                       └─ "abyss_boss_top_record{N}" → double (N = bossId)

B. (fallback / cross-check) UserData._instance [static, offset 0x0]   (dump 26666)
   └─ +0x130 DynamicInfo      InfoBase                                  (dump 26714)
        └─ +0x40 Values       Dictionary<string, EncValue>              (dump 978746)
             └─ cùng bộ key như A (nếu store này là nơi thật)
```

Ưu tiên A vì `_dataDynamicCopy` là `Dictionary`/`SortedDictionary` thường (walk entries array chuẩn il2cpp), trong khi `_dataDynamicList` là `ConcurrentDictionary` (walk bảng buckets phức tạp hơn). Nếu runtime cho thấy copy bị lag 1 frame so với concurrent — chấp nhận được với poll 500ms, vì dữ liệu chỉ mutate sau response network.

### Danh sách field-offset cần emit diff (đề xuất):

| # | Store | Key / Field | Offset | Ghi chú |
|---|---|---|---|---|
| 1 | UD_abyss_info | `abyss_cave_stage` | EncValue+0x0 (double) | **step lượt đào — tín hiệu chính** |
| 2 | UD_abyss_info | `abyss_boss_status` | EncValue+0x0 | **flag boss xuất hiện/kết thúc** |
| 3 | UD_abyss_info | `abyss_boss_type` | EncValue+0x0 | **boss nào (index)** |
| 4 | UD_abyss_info | `abyss_cave_chapter` | EncValue+0x0 | chapter |
| 5 | UD_abyss_info | `abyss_cost_multiplier` | EncValue+0x0 | cost đuốc |
| 6 | UD_abyss_info | `abyss_cave_is_chapter_up` | EncValue+0x0 | flag lên chương |
| 7 | UserData | `_abyssCaveSpeedType` @0xB4 | int | auto mode đổi |
| 8 | UserDataRes proto (nếu poll được trong callback) | `abyssInfo_.abyssCaveStage_ @0x1C`, `abyssBossStatus_ @0x20`, `abyssBossType_ @0x24` | | nguồn chính xác nhất nhưng transient |

Mỗi giá trị đọc là `EncValue.value` (double, offset 0x0 trong struct; EncValue nằm inline trong entry của `Dictionary<string, EncValue>`).

### Verify read-only (tự rà từng chặng):

- DataMgr._instance: static field — rp (read pointer) được sau khi resolve class metadata ✓
- `_dataDynamicCopy` @0x58: ri (read instance field) ✓ — plain Dictionary, walk được bằng layout chuẩn il2cpp (count/buckets/entries) ✓
- `SortedDictionary<DataKey, DataDynamic>`: **cảnh báo** — đây là cây (red-black tree, 2 node con + 4 item payload trong từng `SortedSet+Node`), walk phức tạp hơn Dictionary. Bảng `UD_abyss_info` kỳ vọng ≤ vài row → walk được nhưng phải code đúng node layout (kg +0x20 key, +0x28 left/right/…). Nếu khó: dùng path `_dataDynamicList` (ConcurrentDictionary, layout entries array tuyến tính — dễ hơn tree) hoặc qua `UserData.DynamicInfo.Values` (Dictionary<string, EncValue> thuần, dễ nhất).
- EncValue: rd (read double) trực tiếp, không có encryption ở tầng memory (tên "Enc" chỉ là anti-tamper convention; struct là double trần) ✓
- KHÔNG cần invoke hàm nào ✓ — toàn bộ là walk pointer + read.

Khuyến nghị thực chiến: poll **cả A và B song song** vài phiên, log 2 nguồn, xem nguồn nào cập nhật trước/đúng — đó chính là fixture eval cho capture tool.

---

## 7. Còn thiếu / chưa xác minh

1. **Tên boss thứ 3** — không có trong binary; cần dump bảng `AbyssCaveEnemyInfo`/`AbyssCaveEnemylocation` runtime hoặc file config trong APK.
2. **Ý nghĩa 3 int của `Action<int,int,int>` trong AbyssCaveExplore** — cần disasm lambda `<AbyssCaveExplore>b__1` (RVA 0x48EA304) hoặc quan sát runtime.
3. **Cách `multiple` (số đuốc) được gửi** — body proto rỗng; nghi form param ngoài proto. Xác minh bằng disasm `<AbyssCaveExplore>b__0` (RVA 0x48EA234) hoặc network log 1 lần (chỉ để hiểu protocol, tool vẫn poll thuần đọc).
4. **Nguồn thật giữa `UD_abyss_info` (DataDynamic) vs `UserData.DynamicInfo.Values`** — xác minh runtime (§6).
5. **Giá trị enum của `abyssBossStatus_` / `abyssBossType_`** (0/1/2 nghĩa gì) — thu được từ chính dữ liệu capture (mục đích của tool).
