# SOULS action_type — bảng ngữ nghĩa (4.6.x, UUID 82C958DF)

Nguồn chính, theo thứ tự trọng lượng bằng chứng:

1. **`dump.cs` enum `EBattleAction`** (TypeDefIndex 14326) — tên chính thức của MỌI action_type, không phải đoán.
2. **Disasm `BattleLogHero$$ApplyAction` @0x4104D10** (`research/applyaction_dis.txt`) — interpreter thật: roll prob, filter, jump table 101–124 (bảng tại `0x5ACE138`, 24 entry × 2 byte), bảng 9001–9107 (`0x5ACE168`), nhánh default. Helper giá trị: `ChangeApplyValue` @0x4102A30 (`research/changeapplyvalue_dis.txt`).
3. **Data thật**: `CharacterSkillAction.csv` (2613 dòng logic sau khi gộp 2 dòng chứa `\n` nhúng) + `LanguageSkillDesc.csv` (số hệ số trong desc khớp action_value).
4. Schema runtime `DataBattleAction` / `DataBattleTarget` / `DataNewSkill` trong `dump.cs`.

Kết quả định lượng ở mục 8: **56/56 type xuất hiện trong data đều có tên + nhánh thực thi; 991/1236 dòng có type (80.2%) được verify nghĩa của value bằng ≥2 nguồn độc lập (disasm + desc); 245 dòng còn lại (19.8%) có ngữ nghĩa từ disasm, desc chỉ khớp 0–1 trường hợp.** 0 type "chưa rõ tên".

---

## 1. Interpreter chạy action như thế nào (ApplyAction @0x4104D10)

Signature (dump.cs): `ApplyAction(int behavior_timing, BattleLogHero provider, DataNewSkill skill, List<DataBattleAction> action_list, List<BattleLogHero> target_list)` — gọi trên **this = unit NHẬN action** (đích), `provider` = unit phát action. SkillExecute loop target ngoài, rồi gọi ApplyAction per target.

Trình tự trong hàm (địa chỉ là số cột đầu disasm):

| Bước | Địa chỉ | Ý nghĩa |
|---|---|---|
| Lưu provider | 0x4104DEC | `this[0x208] = provider` |
| Gate timing | 0x4104E1C | timing ∈ {1 Normal, 13 Anger, 2 Active} (bitmask `0x6FFE1FCF00` trên EBattleApplyTiming) → chạy flow đánh; timing khác → nhánh 0x4106450 |
| ActionBefore | 0x4106450→`bl 0x4144634` | `BattleLogic$$ActionBefore` |
| Tiêu năng lượng | 0x410647C–0x410653C | timing 2 (Active): `GetStat(provider, 46)` × anger → trừ anger (EStat 46 = Energy_UseRate); timing 13 (Anger): set `_currentTurnUseAnger @0x9B` + `bl 0x41106C0` dùng anger; timing 1 (Normal): `EnergyAdd_Normal` @0x4108CC4 (năng thường đánh) |
| Loop action_list | 0x4104E48–0x4104EAC | per action: `w22 = [action+0x20] action_type`, `d8 = [+0x28] action_prob`, `d8..d11 = [+0x30..+0x48] value1..4` |
| Ignore filter | 0x4104F18–0x4104F78 | `IsActionTypeIgnore(type)` / `IsActionKeyIgnore(key)` → skip action (set cờ `this[0x18B]` nếu type==101) |
| Filter "không phải actor" | 0x4104F7C–0x4104FD0 | nếu `this[0x50] != 1` (this không phải unit đang hành động) → chỉ chạy whitelist {103–106, 115, 118, 9001–9008, 9102} hoặc action có `effect_compulsion_add` |
| Chặn ReBehavior khi CC | 0x4104FD4–0x4105018 | type 110 + `IsEffect(this, 3001/3002/3003/3004)` → skip (bị CC thì không hành động lại) |
| **Roll action_prob** | 0x4105024 | `IsPercentCheck(action_prob)` @0x4140B60 — fail → skip action. prob=1 luôn pass (1186/1236 dòng có prob=1) |
| ActionLock | 0x4105034–0x4105078 | `IsEffect(this, 2016 Debuff_ActionLock)`: nếu `action_value2` của effect lock == action_type hiện tại → skip (khóa đúng type đó) |
| **Switch action_type** | 0x410508C | `sub w8, w22, #0x65; cmp #0x17` + jump table `0x5ACE138` (types 101–124); type 110/111/114–118 rẽ chung `0x410513C` rồi so lại; ≤9000 đi chuỗi cmp; 9001–9107 jump table `0x5ACE168`; **mọi type còn lại (CC/Status/Buff_*/Change_*) → default `0x4106358` = `AddEffect`** |
| Marking sau action | 0x410580C | `AddMarkingSend(provider, 1, action_key, 1)` + `AddMarkingRecv(this, 1, action_key, 1)` — dấu vết hit cho trigger |
| ActionAfter/Ended | 0x41064E8 | `bl 0x4144700 ActionAfter` + `bl 0x4144738 ActionEnded` (chỉ với timing 1/2/13) |

**Nhánh default = AddEffect** (0x4106358 → `bl 0x4101BAC AddEffect(this, provider, skill, action, timing)`): mọi type tạo trạng thái kéo dài (Buff_Stat 1001, Debuff_Stat 2001, CC_Lock 3001, Status_Shield 4001, Change_* 10001+…) đều đi qua đây — effect được lưu vào `_effectList @0x210` của target, đọc lại value sau bởi hệ effect (ChangeEffect/ApplyEffect) và `ChangeApplyValue`.

### ChangeApplyValue @0x4102A30 — cộng động vào giá trị gốc

Mỗi nhánh gọi `ChangeApplyValue(provider, skill, action, this, &value)` với `&value` đang chứa **action_valueN thô** (đã copy từ ` [+0x30/38/40/48]` ở 0x410507C). Hàm đọc bộ `change_action_enable / change_action_type (1..6) / change_action_value / change_action_max_value / change_action_condition` của action và **cộng thêm** phần động (điều kiện theo effect/mark/GetStat — có `bl 0x40F99C4 GetStat` trong hàm) lên value gốc, có cap `change_action_max_value`. Đây là cơ chế "value scale theo điều kiện lúc thi triển" (vd Heal mẫu 50203: heal +x% theo số marca dịch).

### Bảng nhánh 101–124 (từ jump table `0x5ACE138`, base `0x41050B0`)

| type | target branch | gọi gì |
|---|---|---|
| 101 Attk | 0x41053D4 | GetTargetValue → **GetDamage2** @0x40F9D50 → ×value2 → ChangeDamage @0x4103330 → **ActionHit** @0x40FC940 |
| 102 Heal | 0x410529C | cùng pipeline (w5=0 = heal) → ActionHit |
| 103 Revive | 0x41055C4 | **ActionRevive** @0x410992C(v1', v2', value3) |
| 104/105/106 | 0x41050B0 | **ActionDeleteEffect** @0x41090E4(type, v1, v2, v3, v4) |
| 107 EnergyAdd | 0x4105264 | **ActionEnergyAdd** @0x4109E2C(v1, value2) |
| 108 EnergySub | 0x4105214 | **ActionEnergySub** @0x4109BAC(v1, value2, value3) |
| 109 HealthDiv | 0x4105250 | ActionHealthDiv @0x410B268 (không resolve value) |
| 110/111/114–118 | 0x410513C | rồi so lại từng type: 110 chặn-CC; 111 → **ActionDead** @0x4103CDC; 114 push `0x410CBC8`; 115 pull `0x410CE38`; 116 → **ActionPositionChange** @0x410D0B4 (yêu cầu target_list.Count==2); 117 DamageDiv @0x41060D4 (chia damage cho đồng đội cùng team — dùng state attack lưu ở `this[0x1A8/0x1B8/0x1C0/0x1D4]` từ nhánh 101); 118 ReviveLock set cờ `this[0x88]` + `BattleLog_TargetAction` @0x414561C |
| 112 AngerAdd | 0x4105690 | **ActionAngerAdd** @0x410ADE0(v1, value2) |
| 113 AngerSub | 0x4105620 | **ActionAngerSub** @0x410ABAC(v1, value2) |
| 119 DeleteActionType | 0x41056C8 | ActionDeleteEffect(…, type=119, v1) — xoá effect theo **type = value1** |
| 120 EnergyAbsorb | 0x4105658 | ActionEnergyAbsorb @0x410A0EC(v1, value2) |
| 121 InjuryAdd | 0x41051E0 | ActionInjuryAdd @0x410B010(v1) |
| 122 AbsorbedEnergyDiv | 0x41053BC | ActionAbsorbedEnergyDiv @0x410B5F8(provider, action, target_list) |
| 123 HealthAbsorb | 0x4105718 | ActionHealthAbsorb @0x410A450(v1, hitType=7 BloodAbsorber) |
| 124 UseDebuffAttk | 0x41051AC | ActionUseDebuffAttk @0x410A758(v1) |
| 125 AdditionalAttk | 0x4105FCC | **GetDamage** @0x40F9CE8 (biến thể) hitType=3 Passive → ×value2 → ChangeDamage → ActionHit |

### Nhánh 9001–9107 (jump table `0x5ACE168`, base `0x4105884`)

- **9001–9008** (SendMarking/RecvMarking/ProviderMarking Clear/Sub/Add): `AddMarking` @0x40FC8D4 / `ActionMarkingRecvAdd` @0x410C63C với value1..4 làm tham số marking; value2 = loại marking (thấy 101, 3001, 3003, 3, 5, 22 — id action/marking cần xoá). Dùng để **reset counter trigger** (vd Carmen dưới) hoặc xoá dấu boss.
- **9102** Etc_Effect_ActionKey_Delete @0x4105D0C: `GetEffectInActionKey(this, provider, value1)` → xoá effect theo **action_key = value1** (data: v1 luôn là id action group, vd 502012, 5030691).
- **9103** Etc_Effect_ActionKey_ValueChange @0x4105E34: tìm effect theo action_key = v1, **cộng value2 vào giá trị effect**, chặn bởi value3 (min/max), rồi `ActionEffectChangeValue` @0x40FC0F0.
- **9104/9105/9106/9107** (TurnChange ActionKey/Buff/Debuff/CC) @0x4105884: loop `_effectList`, với mỗi effect khớp lớp (9105 IsBuff / 9106 IsDebuff / 9107 IsCC / 9104 theo action_key) gọi **ActionEffectChangeTurn** @0x40FBBE0 với `addTurn = (int)value1`, `limitTurn = (int)value2`; value3 = filter ownership (1: effect của provider này; 2: + điều kiện timing). Data chuẩn: 606009 "25% chance tăng duration buff 1 turn" = prob 0.25, v1=1, v2=99, v3=2.
- **9201** Etc_MyDead @0x4106314: hạ HP provider về 0 + `ActionDead` — giết unit phát action (skill tự-hy sinh).
- **9202** Etc_ReceiveDamageEdit1 @0x41062CC: đánh dấu "chết lần này thì còn 1 HP" (`this[0x1B0] = health − 1`) — "survive với 1 HP".
- **9203** Etc_HealthDecerease @0x4105AFC: `health -= value2 × GetStat(this, (int)value1)` (value1 = EStat selector), floor, refresh, chết nếu ≤0 — DOT theo % stat.
- **9204/9205/9206/9207** @0x410624C/0x4105A8C/0x41062C4/0x4105C54: sửa damage nhận tiếp theo / **zero** bộ đếm `this[0x130/0x138/0x140]` (AccumulateRecvDamage/Heal/AbsorbHeal — bộ đếm cho select kiểu EBattleTargetValue 101–103).

### Trong data KHÔNG có type nào ngoài enum

56 type gặp trong 2613 dòng đều nằm trong `EBattleAction` — bảng đầy đủ ở mục 3. Các value enum không xuất hiện trong bảng này nhưng dùng ở nơi khác: 4001 Status_Shield (shield tạo qua nhánh khác), 2016 Debuff_ActionLock (check 0x4105034)…

---

## 2. Cơ chế dòng "level-variant" (1377 dòng action_type rỗng = 52.7% data)

Dòng có `action_type` rỗng mang `change_action_id` + `change_action_number` trỏ về 1 dòng gốc và cột `level` = mốc skill level áp dụng. Runtime map vào `DataBattleAction.find_id` (long @0x68) + `find_no` (int @0x70) + dict `data_level_up_check @0x78`.

**Ngữ nghĩa đã verify 3 bộ số độc lập — giá trị là DELTA CỘNG DỒN theo level:**

Ví dụ action 504010 (Harfa active, desc `SkillDesc_50401_0_*`):

| dòng | lv | trỏ tới | delta | giá trị tích luỹ | desc |
|---|---|---|---|---|---|
| no1 | 1 | — (gốc 101) | v2=1.2 | 1.2 | "ATK **120%** damage" |
| no3 | 2 | 504010/1 | v2=+0.1 | 1.3 | "**130%**" |
| no5 | 3 | 504010/1 | v2=+0.15 | 1.45 | "**145%**" |
| no7 | 4 | 504010/1 | v2=+0.15 | 1.60 | "**160%**" |

Và prob cũng cộng dồn: 504010/2 (Silence 2003) prob 0.55 → +0.05 → +0.05 → +0.05 = 0.70, desc "55%/60%/65%/70% chance". Revive 504019: v1 0.55+0+0.05+0.05+0.05 = 0.70, v2 0+0.5+0.15+0.15+0.2 = 1.00 — desc "70% HP, 100% Energy" ✓.

Một action group có thể là **toàn delta** trỏ sang group khác (vd 5040412 của Zenon chỉ chứa 4 dòng delta trỏ `504040/2` + `5040411/2` — scale "gần càng mạnh ATK +15/20/25%" theo level của skill số 3). Cột 14 trong CSV chỉ còn rác (`\n` nhúng).

---

## 3. Bảng action_type → semantics

Đọc value: **v1..v4** = action_value1..4. "duration" tính theo turn của effect tạo ra. Trạng thái verify: **[A]** = disasm nhánh + desc khớp số (≥2 bằng chứng độc lập); **[B]** = disasm nhánh + data, desc khớp 0–1 trường hợp.

### Nhóm tấn công/hồi (101–125)

| type | tên enum | semantics | value semantics | verify |
|---|---|---|---|---|
| 101 | Attk | đòn đánh thường/active | **v1 = EBattleTargetValue** chọn gốc damage (1 = Provider_Attack — 134/139 dòng; 8 = CritDmg?; 12; 7); **v2 = hệ số damage** (1.2 → "120% ATK"); v3 = hitType override (EBattleValueType: 4 Dot, 2 Active…) | [A] disasm 0x41053D4 (GetTargetValue→GetDamage2×v2→ActionHit); 504010 v2=1.2 ↔ "120%" |
| 102 | Heal | hồi HP | **v1 = EBattleTargetValue** nguồn giá trị: 1 = ATK caster (13×), 2 = maxHP caster (21×), 7 = **maxHP target** (12× — "15% max HP của họ"), 21 = LastActionSendRealDamage (3×), 23 = LastBehaviorSendRealDamage (25× — "50% damage gây ra"), 27, 53; **v2 = hệ số**; v3 = hitType override | [A] 504013 v1=7 v2=0.15 ↔ "heal 15% max HP"; 5040202 v1=23 v2=0.5 ↔ "heal 50% damage dealt" |
| 103 | Revive | hồi sinh | **v1 = % HP hồi**; **v2 = % Energy hồi**; v3 = (delay?) | [A] 504019 v1=0.55 v2=0 ↔ "revive with 55% HP, 0% Energy" + chuỗi delta khớp 5 level |
| 104 | DeleteBuff | xoá buff của target | **v1 = số buff xoá** (1 = 1 buff; rỗng/0 = tất cả — 1010061 "Remove all buff effects") | [A] 504031 no2 v1=1 ↔ "removes 1 buff(s)" |
| 105 | DeleteDebuff | xoá debuff | v1 = số debuff xoá (1; 0/rỗng = tất cả) | [A] 501030 no3 ↔ "remove 1 debuff(s)" |
| 106 | DeleteCC | giải CC | v1 = số CC giải (0 = tất cả CC trên target được chọn) | [A] 5040221 ↔ "release 1x ally under CC"; 1010121 "Release all CC" |
| 107 | EnergyAdd | cộng Energy | **v1 = điểm Energy cộng** (10/20/50/100; 1 dòng 0.2) | [A] 5040122 v1=10 ↔ "gain 10 Energy"; 504059 no2 v1=50 ↔ "gain 50 Energy" |
| 108 | EnergySub | trừ Energy | **v1 = điểm Energy trừ** (10–1000) | [A] 504011 v1=30 ↔ "Reduce the enemy's Energy by 30"; delta +10 ↔ "by 40" |
| 109 | HealthDiv | chia/split HP (không thấy trong data 4.6 player) | đọc trong ActionHealthDiv | [B] |
| 110 | ReBehavior | hành động lại | không dùng value; **action_prob = tỉ lệ kích hoạt** (0.2 ↔ "20% chance to use the skill an additional time"); bị chặn khi target đang CC (disasm check 3001–3004) | [A] 2010011 prob=0.2 ↔ desc |
| 111 | InstantKill | giết ngay | không value → ActionDead | [B] disasm 0x4105F80 |
| 112 | AngerAdd | cộng Anger (boss) | v1 = điểm anger (10/15/20) | [B] skill boss 70100xx |
| 113 | AngerSub | trừ Anger | v1 = điểm anger | [B] |
| 114 | PositionPush | đẩy lùi hex | v1 = số ô đẩy (≥1, đẩy tới hết đường) | [B] disasm loop 0x4105AB4 |
| 115 | PositionPull | kéo về | v1 = số ô kéo | [B] |
| 116 | PositionChange | đổi chỗ | không value; **yêu cầu target_list.Count == 2** (disasm 0x4105B94) | [B] |
| 117 | DamageDiv | chia damage cho đồng đội | không value; chia damage hiện tại (state từ cú đánh 101) cho teammate cùng team đang đứng cạnh | [B] disasm 0x41060D4 (check cùng team [0x9C]) |
| 118 | ReviveLock | cấm hồi sinh | không value; set cờ `this[0x88]` + đăng ký BattleLog_TargetAction | [A] 5040501 ↔ "cannot be revived" |
| 119 | DeleteActionType | xoá effect theo type | **v1 = action_type cần xoá** (1003 = xoá Shield — 5060401 "Acid removes all Shields"; 2002 = xoá DoT) | [A] + disasm ActionDeleteEffect(type=119, v1) |
| 120 | EnergyAbsorb | hút Energy | **v1 = tỉ lệ Energy hút** (0.4 ↔ "absorb 40% of their Energy") | [A] 506030 |
| 121 | InjuryAdd | cộng vết thương (Injury) | v1 = lượng injury | [B] |
| 122 | AbsorbedEnergyDiv | chia Energy hấp thụ | không value; chia theo target_list | [B] |
| 123 | HealthAbsorb | hút HP | v1 = tỉ lệ; hitType cố định 7 BloodAbsorber | [B] |
| 124 | UseDebuffAttk | dùng ATK-buff của target làm gốc damage | v1 = ? | [B] |
| 125 | AdditionalAttk | đòn thêm (passive) | như 101 nhưng hitType ép = 3 Passive, đi qua GetDamage @0x40F9CE8 | [B] disasm 0x4105FCC |

### Nhóm effect (mặc định = AddEffect @0x4101BAC)

| type | tên enum | semantics | value semantics | verify |
|---|---|---|---|---|
| 1000 | Buff_Bundle | tạo buff tổng hợp | như 2000; action_key tự tham chiếu group | [A] 501072 ↔ desc CC-res buff |
| 1001 | **Buff_Stat** | buff chỉ số | **v1 = duration turns** (0 = trong lúc effect tồn tại, 99 = vĩnh viễn battle); **v2 = EStat id**; **v3 = mức** (tỉ lệ với stat rate, flat với stat flat) | [A] ×7 desc: v2=13↔"Lifesteal +120%", v2=14↔"CC Res +50%", v2=18↔"Damage Taken −12%", v2=51↔"ATK +20%", v2=4↔"Speed +8" (flat), v2=53↔"HP +10%", v2=20↔"Magic Res +10%" |
| 1002 | Buff_Heal (HoT) | heal mỗi turn | v1 = duration; v2 = nguồn (1 = ATK); v3 = heal/turn ("HoT 45% of ATK for 3 turns" = v1=3 v2=1 v3=0.45) | [A] 503040 no2 |
| 1003 | Buff_Shield | khiên | v1 = duration; v2 = nguồn (2 = maxHP caster); v3 = tỉ lệ ("Shield 35% of max HP, 1 turn" = v1=1 v2=2 v3=0.35) | [A] 504059 no3 |
| 1004 | Buff_IgnoreActionType | miễn nhiễm action type | **v2 = action_type bị vô hiệu** (2003 = miễn Silence — desc "Immune to Silence"); v1 = số lần/charges (99 = vô hạn) | [A] 7010011 v2=2003 ↔ desc |
| 1005 | Buff_IgnoreActionKey | miễn action theo key | v2 = action_key | [B] (0 dòng trong data) |
| 1006 | Buff_DamageEdit | sửa damage | v1 = phạm vi loại damage (1/2); v2 = tỉ lệ sửa (±%) | [B] 5030921 v1=1 v2=0.2 |
| 1007 | Buff_StealStat1 | cướp chỉ số | v1 = duration-ish (99); v2 = EStat bị cướp (1 = ATK) | [B] |
| 1008 | Buff_Bomb | bomb (buff) | như 2007 | [B] (0 dòng) |
| 1009 | Buff_HealthRateStat | stat scale theo HP | v1 = duration; v2 = EStat (9?); v3 = mức; v4 | [B] 1 dòng (Tetanus 5020921) |
| 1010–1020 | Buff_EnergyRateStat / IgnoreDebuff / IgnoreEnergySub / ActionKeyDamageSend/Recv / StealStat2 / IgnoreStatDebuff / BlinkTarget / ForcePatience / Overawe / ImmuneOverawe | biến thể buff | cùng họ value (duration/EStat/mức) | [B] enum-only, 0 dòng trong data |
| 2000 | Debuff_Bundle | tạo debuff tổng hợp | action_key tham chiếu | [B] 1 dòng |
| 2001 | **Debuff_Stat** | debuff chỉ số | như 1001: v1 duration, **v2 EStat** (51 ATK ×21, 18 HitRecv ×14, 52 DEF, 4 Speed (flat "Speed −10"), 25 HealRecv "Healing Received −40%"), v3 mức | [A] ×4 desc |
| 2002 | Debuff_Attk (DOT) | DoT | **v1 = duration; v2 = nguồn (1 = ATK); v3 = hệ số mỗi tick** ("ATK 48% DoT for 3 turns" = v1=3 v2=1 v3=0.48; 10504051 "35% ATK, 2 turns") | [A] ×2 desc |
| 2003 | Debuff_Silence | câm lặng | v1 = duration ("Silence 1 turn" v1=1); prob = tỉ lệ dính | [A] ×2 |
| 2004 | Debuff_Aggro | khiêu chiến (Provoke/Taunt) | v1 = duration | [A] 503010 ↔ "Provoked 1 turn" |
| 2005–2019 | Debuff_EnergyLock / CurseOfHeal / HealthRateStat / EnergyRateStat / Glare / IgnoreBuff / ActionKeyDamageSend/Recv / EnergyMax / IgnoreStatBuff / ActionLock / EffectLock / IgnoreActionType / IgnoreActionKey | họ debuff | cùng họ; **2016 ActionLock** có value2 = action_type bị khoá (disasm check 0x4105034) | [B] enum + disasm |
| 2007 | Debuff_Bomb | bomb | **v1 = số turn trước nổ** (2 ↔ "explode 2 turns later"); **v2, v3 = action group của vụ nổ** (5040902/5040903) | [B+] 5040901 ↔ desc |
| 3001 | CC_Lock | Stun/Freeze/Restraint (không hành động) | **v1 = duration**; action_key = VFX (70008/70009/70010/70013 phân biệt Stun/Freeze/…) | [A] ×4 desc ("Stun 1 turn", "Restraint 1 enemy … 1 turn", "Freezes … 1 turn", "70% Sandstorm 1 turn") |
| 3002 | CC_Expulsion | trục xuất | v1 duration | [B] 0 dòng |
| 3003 | CC_Sleep | ngủ | v1 = duration ("Sleep 1 turn" ×3 desc; đánh dậy mất hiệu lực — behavior) | [A] |
| 3004 | CC_Vine | trói | v1 duration | [B] 0 dòng |
| 4001 | Status_Shield | trạng thái khiên hệ thống | — | [B] 0 dòng |
| 4002 | Status_Blink | né (blink/dodge) | v1 = duration/số lần | [B] 503072 v1=2 |
| 4003 | Status_EnergyUse | "surge" — đòn mạnh hơn theo Energy | disasm nhánh 101: nếu target có effect 4003 → damage × (1 + field0x40/field0xA8 × value2 của effect 4003) rồi tiêu energy (0x4108FEC/0x4112C5C pair). v2 = hệ số surge | [B] disasm + 5030732 |
| 4004 | Status_ImmuneShield | miễn nhiễm damage (không nhận damage) | v1 = duration ("will not receive damage for 1 turn") | [A] 1010171 |
| 4005/4006/4101/4500/4501 | Status_Heal/Attk/ExcludeTarget/Middle/ImmuneShieldOnce | trạng thái hệ thống | — | [B] enum-only |
| 9001–9008 | Etc_Send/Recv/ProviderMarking Clear/Sub/Add | xoá/trừ/cộng marking | v1 = phía (1); **v2 = loại marking** (101 đánh thường, 3001 CC, 3003, 3 Patience, 22 CriAttk); v3/v4 = lượng/flags. Dùng reset counter trigger (Carmen) | [B] disasm AddMarking/ActionMarkingRecvAdd + data |
| 9102 | Etc_Effect_ActionKey_Delete | xoá effect theo key | **v1 = action_key** (id action group phát effect) | [B+] disasm GetEffectInActionKey; data v1 luôn là group id |
| 9103 | Etc_Effect_ActionKey_ValueChange | sửa giá trị effect | **v1 = action_key; v2 = delta; v3 = cap** (disasm: giá trị mới = cũ + v2, chặn theo dấu v2/v3) | [A] DoT giảm −4%/−5%/−10% per stack (4020231, 5010333, 5020231, 5050532) |
| 9104–9107 | Etc_Effect_TurnChange_ActionKey/Buff/Debuff/CC | tăng/giảm turn của effect | **v1 = addTurn; v2 = limitTurn (99 = trần); v3 = filter (2 = effect do provider tạo)**; prob = tỉ lệ ("25% chance tăng duration buff 1 turn" = prob 0.25 v1=1 v2=99 v3=2) | [A] 606009/606004/606010 desc ×3 |
| 9201 | Etc_MyDead | giết chính unit phát | không value | [B] disasm |
| 9202 | Etc_ReceiveDamageEdit1 | cú đánh tiếp không giết (còn 1 HP) | v1 = bật (1) | [A] 504059 ↔ "gain a Shield … and survive" (cùng group), disasm `health−1` |
| 9203 | Etc_HealthDecerease | trừ HP theo % stat | v1 = EStat selector; v2 = tỉ lệ | [B] disasm |
| 9204 | Etc_ReceiveDamageEdit2 | sửa damage nhận (giảm %) | v1 = tỉ lệ giảm (0.35/0.36) | [B] 2 dòng |
| 9205–9207 | Etc_ResetAccumulate* | reset bộ đếm damage/heal tích luỹ | không value (zero field 0x130/0x138/0x140) | [B] disasm |
| 10001 | Change_Effect_Stack | bật/đổi stack của effect cùng group | v1 = stack delta (0/empty = bật) | [B] 86 dòng |
| 10002 | Change_Effect_Die_Ignore | effect sống qua cái chết | (cờ) | [B] 29 dòng |
| 10003 | Change_Effect_Delete_Ignore | effect không bị xoá bởi DeleteBuff/Debuff/CC | (cờ) | [B] 89 dòng |
| 10004 | Change_Effect_Delete_Round | effect không hết theo round | (cờ) | [B] 0 dòng |
| 10005 | Change_Effect_Delete_Turn | effect không hết theo turn | (cờ) | [B] 5 dòng |
| 10006 | Change_Effect_CompulsionAdd | effect gắn kể cả khi không hợp lệ (chết…) | (cờ) — cùng cờ `effect_compulsion_add` được whitelist trong filter ApplyAction | [B] 1 dòng |
| 10007/10008 | Change_Effect_Delete_ProviderDie / Apply_ProviderLive | effect hết/không khi provider chết | (cờ) | [B] 0 dòng |
| 10101–10106 | Change_Attack_Ignore_Defend / Ignore_Effect / **Distance** / Cri_Ignore_Defend / **Penetration** / **Ignore_All** | sửa thuộc tính đòn của action | v1 = bật/mức (10103: **v1 = ATK bonus theo khoảng cách, cộng dồn theo level** — "closer → higher ATK, max 15/20/25%" với 0.15/0.20/0.25; 10105 v1=0 bật penetration; 10106 v1=1 = true damage "30% own HP") | [A] 10103 (Zenon 5040412, 3 level khớp desc); [B] 10105/10106 |
| 10201–10206 | Change_ActionValue_1..6 | cộng vào action_valueN của action | **v1 = delta; v2 = cap/neo** (503019: Provoked 45% +0.05 → cap 0.55 khớp desc 2 turn…; 502013 −0.05) | [B] 10201 ×3; 10202 xem dưới [A] |
| 10202 | Change_ActionValue_2 | cộng value2 theo stack | **v1 = mức cộng mỗi stack; v2 = action group được sửa; v3 = trần stack** ("heal 4% maxHP **for each** poisoned enemy" = v1=0.04 v2=5040530 v3=10; Dextor v1=10 v3=1000) | [A] ×2 desc |
| 10301 | Change_AtkHeal_1 | trần heal/attack | v1 = loại; **v2 = cap ×** (1.5 ↔ "Shield cannot exceed 150%") | [B+] 505020 |
| ±999/±998/−100..−108 | Hidden_* | action ẩn nội bộ (RoundStart/RoundEnded/EffectAdd/Delete/ChangeValue/ChangeStack/ChangeTurn/EnergyChange/AngerChange/RefreshHero/EffectApplyValue) — runtime sinh, không nằm trong CSV | — | [B] enum-only |

---

## 4. Trigger của skill (cột CharacterSkill.csv)

Runtime `DataNewSkill`: `trigger1_target (DataBattleTarget) / trigger1_count / trigger1_compare` + bộ `trigger1_limit_battle/round/turn`; cột CSV 18/19/20 = trigger_target (mst_target_id) / trigger_count / trigger_compare; cột 21–23 = bộ 2.

- **execute_timing (cột 10) = EBattleApplyTiming** — value thấy trong data: 1 Normal (đánh thường, motion="Attack"), 2 Active (active skill, motion="Skill"), 3 RoundStart ("At the start of (every 3) round(s)"), 5 TurnEnded, 6 TurnEffectEnded (hook "Upon death" khi đi cùng execute_dead), 8 ActionBefore, 9 ActionAfter ("When attacked/killing" — Carmen 50405 #2: execute_dead=1 + timing 9 + ReviveLock = "khi Carmen hạ đối thủ"). Skill được dùng khi currentTiming ∈ execute_timing_list.
- **execute_dead (cột 9) = 1**: skill vẫn xét khi unit đã chết — mọi desc "Upon death" đều có cờ này hoặc trigger target chọn Dead (select_type 19).
- **execute_limit_battle/round/turn (cột 5/6/7)**: trần số lần chạy — disasm `IsTriggerTargetEnable` @0x4107D68: đếm theo dictionary per (hero, skill) ở `this[0x300/0x308/0x310]` (và bộ trigger2 ở `0x318/0x320/0x328`), điều kiện pass = **count < limit**; limit < 1 = không giới hạn. ("once per battle" = limit_battle 1.)
- **trigger_target (cột 18)** = mst_target_id → dòng `CharacterSkillTarget` mô tả sự kiện kích (ai/cái gì thỏa điều kiện). **trigger_count (cột 19) + trigger_compare (cột 20)**: ngưỡng so với số unit/marking khớp target (deck luôn thấy 1/1 = "≥ 1 match").
- **CharacterSkillExecute.csv**: override per (skill, number, change_level) — execute_battle/round/turn bật mốc + action_prob riêng per level.

## 5. Target resolution — find_id/find_no + CharacterSkillTarget

- **Trên DataBattleAction**: `find_id/find_no` (CSV `change_action_id/change_action_number`) = tham chiếu dòng action khác (cơ chế level-variant mục 2) và là khoá cho `BattleLogic$$GetActionDataFromKeyOrType` @0x4144A68 khi effect cần action gốc của mình; `bundle_key @0x80` (runtime, không có cột CSV) = nhóm action bắn cùng lúc (is_bundle_main/is_bundle_action cho viewer).
- **Trên DataBattleTarget** (cột CharacterSkillTarget.csv):
  - `team_type` (col3) = **EBattleTeam**: 1 My (459×), 2 Ally (238×), 3 Enemy (287×), 4 Every (10×), 5 TimingLastTarget (3×), 6 TimingTarget (23× — "unit vừa hit mình", Carmen poison-counter), 7 TimingAllTarget, 8 ActionProvider, 9 MyExcludeAlly. Disasm `GetTargetList` @0x4108670 unpack bitmask `this[0x368/0x36C]` vào bool[8] theo bit 1..8.
  - `team_value1` (col6) = số slot hàng (504010: 3 = "front row" 3 ô; 504011: 2?).
  - `select_type` (col14) = **EBattleTarget**: 1 MarkingSend (100×), 2 MarkingRecv (116×), 3 MarkingTotalSend, 5 MarkingTotalRecv, 7 HealthPercent1 (90×), 9 EnergyPercent, 13 StatValue (19×), 18 CC (9× — "ally under CC"), 19 Dead, 20 CharacterTribe (33×), 21 CharacterAttribute, 22 HaveActionKey (25× — "unit có action_key = select_value1", vd 70007), 23 HaveActionType, 24 CharacterJob, 27 MeterValue.
  - `select_value1..4` (col15–18) + `select_compare` (col19: 1/2) + `select_sort` (col20: 0–3) + `select_count` (col21) + `select_count_rnd` (col22): bộ lọc/sort/lấy N. Ví dụ đã decode: 5040211 = select_type 13 (StatValue) + value1=3 (EStat Health) + sort 1 → "ally with the highest max HP"; 10504052 = select_type 5 + value4=3 → "tích 3 mark nhận damage" ("Every 3 times you are attacked"); 5040221 = select 18 + count 1 → "1x ally under CC".
  - `result_symmetry/result_value*` (col23–30) + `next_target_logic/next_target_id` (col32/33 = "and" + id): chuỗi target phụ (5040120 → 504012099).

## 6. Các enum kèm theo (trích dump.cs — đầy đủ trong file)

- **EBattleApplyTiming**: 1 Normal, 2 Active, 3 RoundStart, 4 TurnStart, 5 TurnEnded, 6 TurnEffectEnded, 7 RoundEnded, 8 ActionBefore, 9 ActionAfter, 10 My_DeadReady, 11/15/37 HitReady1/2/3, 12 BattleEnded, 13 Anger, 14 My_Dead, 19 HealReady, 20 HealAfter, 21 BattleStart, 22–24 My_Turn*, 25–26 My_ActionBefore/After, 27 DeadReady, 29 Dead, 31–35 My_*…
- **EBattleValueType** (hitType): 1 Normal, 2 Active, 3 Passive, 4 Dot, 5 Bloodsucking, 6 Recovery, 7 BloodAbsorber, 8 Normal_Active_Passive, 9 Anger, 10 DamageDiv.
- **EBattleTargetValue** (ngôn value1 của 101/102/1003): 1 Provider_Attack, 2 Provider_MaximumHealth, 3 Provider_Health, 6 Target_Attack, 7 Target_MaximumHealth, 8 Target_Health, 17/18 Defend, 21–24 Provider_*RealDamage, 25–28 Target_*RealDamage, 51–68 LastAction/Behavior Send/Recv Heal/OverHeal, 101–103 Provider_AccumulateRecv*.
- **EStat** (v2 của 1001/2001): 1 ATK, 2 DEF, 3 HP, 4 Speed, 5 CritRate, 6 CritDmg, 7/8 CritRes, 9 Patience, 10 Precision, 11 Penetration, 12 Recovery, 13 Bloodsucking, 14 CCImmune, 15 PhysATK, 16 MagATK, 17 HitRecv_Res, 18 HitRecv_Rate (Damage Taken), 19/20 Phys/Mag HitRecv, 21–24 HitRecv theo hitType, 25–32 HealRecv_*, 33–43 HitSend/HealSend theo hitType, 44–49 Energy_*, 51–56 ATK/DEF/HP/Speed/Phys/Mag Rate, 57 CCPrecision, 101–105 Current*.
- **ECalculationType** (GetDamage2): Damage_Base=1…Damage_UseDebuffAttk=27, Defend=100, Defend_Penetration=102, Defend_IgnoreAll=103, Defend_TrueDamage=105, Defend_IgnoreCritical=114.
- **EBattleBehaviourType**: 0 All, 1 Normal, 2 Active, 3 Anger, 4 Passive.

## 7. Mapping deck user (mst 50401–50413) — từng dòng

Hero: 50401 Harfa, 50402 Void, 50403 Amanda, 50404 Zenon, 50405 Carmen, 50406 Dextor, 50407 Ash, 50408 Fleta, 50409 Ripper, 50410 Nox, 50411 Melantha, 50412 Muerte, 50413 Sekhrus. (Dấu "=" = dòng delta level, đính kèm số cộng dồn.)

### 50404 Zenon (mst 50404)

| action group / dòng | nội dung | giải nghĩa |
|---|---|---|
| 504040 no1 | 101, v1=1, v2=1.3 | Active "Chain Hook": đòn ATK ×130% lên hàng trước (desc "Deal ATK 130%…") |
| 504040 no2 | 10103, v1=0 v2=0 v3=1 | bật sửa damage theo khoảng cách (v1 = bonus ATK, được group 5040412 bơm theo level) |
| 504040 no3 | 2001, v1=2 v2=25 v3=0.4 | debuff 2 turn: **HealRecv −40%** (EStat 25) — "reduces Healing Received by 40% for 2 turns" |
| 504040 no4..9 | = | v2 +0.1/0.1/0.1 (130→140→150→160%) và v3 +0.1/0.1/0 (40→50→60→60%) — khớp desc 4 level |
| 5040411 no1/no2 | 101 v1=1 v2=1 + 10103 | đánh thường ×100% + bật distance |
| 5040412 (toàn delta) | = 504040/2, 5040411/2 | v1 +0.15/+0.05/+0.05 → bonus theo khoảng cách 15/20/25% (desc passive 1) |
| 504042 no1 | 3001, v1=1, key=70009 | CC "Restraint" 1 turn mỗi 4 round (desc passive 2) |
| 5040421 no1/no2 | 1001 v2=53 v3=0.1; 1001 v2=20 v3=0.1 | buff thường: HP +10% (EStat 53 HealthRate) + Magic Res +10% (EStat 20) |
| 504043 no1 | 1001, v1=0 v2=18 v3=0.12 | buff thường: Damage Taken −12% (EStat 18 HitRecv_Rate) |
| 504049 no1 | 2001, v1=1 v2=25 v3=0.5 | debuff HealRecv −50% 1 turn |

### 50401 Harfa

| group | dòng | giải nghĩa |
|---|---|---|
| 504010 | 101 v1=1 v2=1.2 (+delta →1.3/1.45/1.6); 2003 prob .55 v1=1 (+.05 →.70) | active: ×120–160% hàng trước + 55–70% Silence 1 turn |
| 504011 | 101 v2=1; 108 v1=30 (+10) | đánh thường + trừ 30→40 Energy (desc passive 1) |
| 5040111 | 1001 v2=14 v3=0.5 (+0.3→0.8) | CC Res +50%→+80% |
| 5040121 | 1001 v1="" v2=20 v3=0.2 (+0.1) | Magic Res +20→30% (EStat 20 HitRecv_MagicalRate) |
| 5040122 | 107 v1=10 | nhận đòn magic → +10/20/30 Energy (desc passive 2) |
| 504013 | 102 v1=7 v2=0.15; 1001 v1=2 v2=18 v3=0.12 | chết: heal đồng đội 15% maxHP (v1=7 = maxHP target) + buff −12% damage taken 2 turn |
| 504019 | 103 v1=0.55 v2=0 (→0.70/1.00) | hồi sinh sau 2 round, 55→70% HP, 0→100% Energy |

### 50402 Void

| group | dòng | giải nghĩa |
|---|---|---|
| 5040201 | 101 v1=1 v2=1.6 (+.15/0/.15) | active ×160–190% 1 mục tiêu |
| 5040202 | 102 v1=23 v2=0.5 (+.05/.15/0) | heal toàn team 50–70% damage gây ra (v1=23 = LastBehaviorSendRealDamage) |
| 5040211 | 1001 v1=1 v2=13 v3=1.2 | buff Bloodsucking +120% 1 turn cho ally maxHP cao nhất |
| 5040212 | 1001 v1=2 v2=13 v3=0.6 | từ round 2: Bloodsucking +60%→80% 2 turn cho ally HP thấp nhất |
| 5040221 | 106 v1=0 | đầu round giải CC (1→2 ally theo select_count) |
| 5040231 | 2001 v1=1 v2=4 v3=10 (+10/0) | đầu round: Speed −10→−20 1 turn cho enemy ATK cao nhất (EStat 4 flat) |
| 5040232 | 1001 v2=4 v3=30 | buff Speed +30 (desc _3_3 "Speed +30") |
| 5040291 | 118 | ReviveLock — "Enemies killed by Void cannot be revived" (desc _9_) |
| 5040292 | 1001 v1=1 v2=18 v3=0.15 (+0/.05/.05) | buff Damage Taken +15→25% 1 turn cho ally (tier B — chưa khớp desc riêng) |

### 50403 Amanda

| group | dòng | giải nghĩa |
|---|---|---|
| 504030 | 101 v1=1 v2=1.55 (+.1/0/.2 → 1.65/1.65/1.85); 2001 v1=1 v2=51 v3=0.25 (+0.05/0/.05, v1 +1) | active ×155–185% lên enemy ATK cao nhất + ATK −25→−35% 1→2 turn |
| 504031 | 101 v1=1 v2=1.25 (+.15 → 1.40); 104 v1=1 | đánh thường ×125→140% + xoá 1 buff (desc passive 1) |
| 504032 | 108 v1=30 (+10/+10) | chết: trừ 30→50 Energy toàn enemy (desc passive 2, limit_battle=1) |
| 504033 | 2001 v1=1 v2=51 v3=0.15 (v1 +1/+1) | đầu battle: ATK −15% toàn enemy, 1→3 turn |
| 504039 | 108 v1=10 (+10/+10); 104 v1=0 | mỗi 3 round: trừ 10→30 Energy + xoá **hết** buff enemy ATK cao nhất (desc passive 9) |

### 50405 Carmen

| group | dòng | giải nghĩa |
|---|---|---|
| 504050 | 2002 v1=3 v2=1 v3=0.48 (+.05/.06/.03); 118 | active: Poison toàn enemy, DoT 48→62% ATK 3 turn + không được hồi sinh |
| 5040501 | 118 | (phần "cannot be revived" của cùng skill, timing 9 execute_dead) |
| 504051 | 1001 v1=0 v2=51 v3=0.2 (+.05/.05) | ATK +20→30% khi đánh vào enemy đang Poison |
| 504052 | 1001 v1=1 v2=51 v3=0.2 (v1+1, +.05) | đầu mỗi 3 round: ATK +20→25% 1→2 turn |
| 504053 | 102 v1=2 v2=0; 10202 v1=0.04 v2=5040530 v3=10 (+0/.02) | đầu round: heal 4→6% maxHP **mỗi** enemy đang Poison (Change_ActionValue_2 cộng theo stack) |
| 504059 | 9202 v1=1; 107 v1=50 (+20/+10/+20); 1003 v1=1 v2=2 v3=0.35 (v1+1, +.1×2) | sắp chết: sống lại với khiên 35→55% maxHP (1→2 turn) + 50→100 Energy, 1 lần/battle |

### 50406 Dextor (điểm nhấn)

| group | dòng | giải nghĩa |
|---|---|---|
| 5040602 | 101 v1=1 v2=1.15 (+.15/.2/.1); 5040603: 107 v1=0 + 10202 v1=10 v2=5040601 v3=1000 (+5×3) | active ×115–160% + "Energy ally cạnh +10 mỗi enemy bị hit" (Change_ActionValue_2 cộng vào chính action 107, cap 1000) |
| 5040611 | 1001 v1=3 v2=51 v3=0.15 (v1+1, +.04/.05) | buff ATK +15→24% 3→5 turn |
| 5040612 | 1001 v2=11 v3=0.15; 1001 v2=14 v3=0.3 (+.2) | buff Penetration +15% + CC Res +30→50% |
| 504062 | 1001 v1=0 v2=7 v3=0.3 (+.05/.05) | Crit Res +30→40% (EStat 7 CriticalPerRes — desc _2_1; lưu ý v2 của 1001 là EStat, khác không gian với v1 của 102) |
| 5040631 | 102 v1=7 v2=0.21; 1001 v1=0 v2=1 v3=0.18 key=2; 10001 | heal 21% maxHP + buff ATK +18% (key 2) + stack change |

(50407–50413 cùng khuôn mẫu — đủ bộ rule ở mục 3 để giải nốt; dump thô 13 hero còn tại `/tmp/souls_analysis/deck_dump.txt`.)

## 8. Verify cuối — coverage

- Tổng dòng logic: **2613** (file 2615 dòng thô, 2 chỗ `\n` nhúng gộp). Theo type: **1236 dòng có action_type**, 1377 dòng delta level (52.7%).
- **56/56 type trong data khớp enum EBattleAction** (0 type lạ, 0 type thiếu tên).
- Phân bố type nóng: 1001 Buff_Stat 392 (15.0%), 101 Attk 139, 10003 Change_Effect_Delete_Ignore 89, 10001 Change_Effect_Stack 86, 102 Heal 78, 2001 Debuff_Stat 69, 107 EnergyAdd 62, 3001 CC_Lock 30, 10002 29, 108 EnergySub 28, 1003 Buff_Shield 24, 2002 DoT 21, 10202 Change_ActionValue_2 19…
- **Value semantics verify ≥2 nguồn (tier A): 991 dòng = 80.2% số dòng có type.** Tier B (disasm-only hoặc 1 desc): 245 dòng = 19.8% — riêng lẻ: 10001 (86), 10003 (89), 10002 (29) đều là cờ Change_* giá trị rỗng, 10202 đã [A]…
- **0 dòng "chưa giải thích được"** ở tầng tên+hành vi; tầng giá trị: còn 12 type chỉ có 1 instance chưa đối chiếu desc (113, 120 đã đối chiếu, 122, 1006/1007/1009, 9104, 9204, 2007, 4002, 4003, 10301, 10006) — tổng 12 dòng rời rạc, không ảnh hưởng engine player-hero.
- **Type "nóng" có bằng chứng mỏng nhất: 10001/10002/10003 (Change_Effect_* — 204 dòng) chỉ decode ở mức "cờ cấu hình effect" (giá trị cột hầu hết rỗng), chưa có desc riêng để khớp số.** Ưu tiên lượt sau nếu cần dựng effect-stack chính xác 100%: dump desc cho pet/master skill 1050xxxx/1010xxx nơi 3 type này sống.

## 9. Việc còn lại cho engine TS

1. Port enum `EBattleAction`/`EBattleTargetValue`/`EStat`/`EBattleApplyTiming`/`EBattleValueType` vào `engine/types.ts` (đang thiếu gần hết).
2. Loader CSV phải xử lý dòng delta (mục 2) — gộp cộng dồn theo level trước khi đưa vào `DataBattleAction`.
3. `ApplyAction` mock theo mục 1: roll prob → ActionLock(2016) → switch → default AddEffect; dùng bảng mục 3 cho value1..5.
4. Phần còn chưa bám: `GetDamage2` chi tiết operand (đã có khung ở battle-logic.md §4), hệ effect đọc lại value (ChangeEffect/ApplyEffect — cần disasm tiếp nếu muốn stack/turn chính xác từng effect type).

---
*Tạo 27/12 từ dump 82C958DF. Disasm mới: `research/applyaction_dis.txt` (ApplyAction 0x4104D10–0x410656C), `research/changeapplyvalue_dis.txt` (0x4102A30–0x4103330). Jump table bytes trích tại 0x5ACE138/0x5ACE168 của UnityFramework.*
