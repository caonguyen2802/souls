# SOULS Battle Logic — Research (4.6.x, UUID 82C958DF)

Nguồn: dump.cs + script.json tại `/Users/NguyenCao/souls/out/` (Il2CppDumper, binary trùng device đang chạy → mọi RVA khớp dylib).

## 1. Kiến trúc tổng — script-driven interpreter

Battle KHÔNG hard-code skill. Skill = script config (`DataNewSkill`) gồm 3 list:

- `all_round_list` (`List<DataBattleRound>`) — cấu trúc turn trong skill
- `all_target_list` (`List<DataBattleTarget>`) — target từng action
- `all_action_list` (`List<DataBattleAction>`) — hiệu ứng: đòn/buff/heal/DOT...
- + `changed_*_list` — biến thể khi level-up skill

`DataBattleAction`: `{index, number, level, action_type, action_prob, action_value1..5, action_value1_list, action_key, find_id, find_no, bundle_key, _change_* , change_action_target, effect_stack_value}` — engine = interpreter đọc action_type + values + target rồi thực thi qua calculator chain.

**Nguồn script**: `DataMgr._dataSkill @0x68 = Dictionary<DataKey, List<DataNewSkill>>`; quan trọng hơn — `InfoHero.ListNewSkill @0xA0` (backing `<ListNewSkill>k__BackingField`) — **mỗi InfoHero runtime đã giữ sẵn scripts của nó** → dylib dump được toàn bộ skill thật per hero.

## 2. Class map + addresses chính

| Hàm | Address | Vai trò |
|---|---|---|
| `BattleLogic$$StartBattle` | 0x413b034 | entry trận |
| `BattleLogic$$Init` | 0x4140e84 | setup |
| `BattleLogic$$StartRound` | 0x413d4b8 | bắt đầu round |
| `BattleLogic$$RoundCheck` | 0x413ea90 | điều kiện kết thúc |
| `BattleLogic$$TurnStart` | 0x41447e8 | khởi tạo turn |
| `BattleLogic$$PlayTurn` | 0x413e038 | vòng hành động 1 turn |
| `BattleLogic$$EndedRound` | 0x413e7b4 | kết thúc round |
| `BattleLogic$$ResortingList` | 0x4143580 | **sort thứ tự hành động** |
| `BattleLogic$$findAttackHero` | 0x4146100 | chọn target |
| `BattleLogic$$SettingPrioritySkillData` | 0x4142f20 | priority queue skill (`PrioritySkillData {priority, sort_value1/2, hero, heroSkills}`) |
| `BattleLogic$$SkillExecute` | 0x413ec90 | thực thi skill (giai đoạn chuẩn bị + log) |
| `BattleLogic$$PreSkillExecute` / `PostSkillExecute` | — | pre/post timing effects |
| `BattleLogic$$GetActionDataFromKeyOrType` | 0x4144a68 | lookup action trong script |
| `BattleLogic$$ActionBefore/ActionEnded` | 0x4144634/— | timing hooks |
| `BattleLogHero$$GetDamage2` | 0x40f9d50 | **damage thật** |
| `BattleLogHero$$GetDamage / GetDamageOnlyCritical` | 0x40f9ce8 / 0x40fa83c | biến thể |
| `BattleLogHero$$Behavior` | 0x41041ec | quyết định hành động per hero trong turn |
| `BattleLogHero$$GetStat` | 0x40f99c4 | stat lookup theo EStat index |
| `BattleLogic$$GetResultDamage / GetResultHealth` | 0x414c5e4 / 0x414c67c | áp damage/heal lên target |

## 3. Turn flow (từ callee map PlayTurn, disasm `research/playturn_dis.txt`)

Mỗi turn:
1. `ResortingList` — sắp xếp hành động: sort key = `GetStat` (speed) + tie-break `Team @0x9C`/`Position @0xA0` (disasm có `ldr [x0,#0xa0]`, `ldr [x0,#0x9c]; cmp #1`) — **verify stat index của speed khi port** (EStat memory: SpeedRate=54, base speed nghi=4)
2. Loop per hero: `get_IsLive` → `get_IsAngerEnable` (energy đủ cho active?) → `Behavior` (@0x41041ec — callee: IsEffect, AddMarkingSend/Recv, IsExistTiming, gọi ngược TurnStart/SkillExecute/Pre/PostSkillExecute)
3. End-of-turn lifecycle (buff/ex Effects):
   - `ClearDamage` → `BattleLog_PlayData`
   - `SubEffect_TurnDelete` → `SubEffect_Provider` → `ChangeEffect` → `ApplyEffect` → `EffectDelete`
4. `SkillExecute` khi điều kiện → `ClearTurnStatus`

## 4. Damage pipeline (callee map GetDamage2, `research/getdamage2_dis.txt`)

Thứ tự trong hàm:

1. `ClearDamageCalculationInfo` → reset
2. `CalculationSet` — base = ATK (GetStat) × multiplier từ action_value1 (theo skill script)
3. `GetCriticalType` — crit roll
4. Distance check: `attack_action_distance_min/max/logic` + `Vector2.Distance` + `GetPositionDistanceRate` — **vị trí hex ảnh hưởng damage**
5. Buff multipliers: `CalculationMultiplyAdd` (buff +X%), `CalculationMultiplySub` (debuff −X%), `CalculationMultiply` — chạy theo effect list hero
6. Penetration group: `attack_action_penetration`, `attack_action_penetration_rate`, `attack_action_ignore_defend`, `attack_action_ignore_defend_rate`, `attack_action_cri_ignore_defend(+rate)` — config từ action, đọc thẳng DataBattleAction getters
7. `CalculationSub` — trừ DEF sau penetration
8. `GetTribeCounter` — khắc hệ (±%)
9. `IsPercentCheck` — phân biệt %/flat
10. `CalculationMultiplyDebuffAttk` — debuff giảm ATK caster
11. `CalculationLastValue` — final value

Hằng số thấy trong asm: damage-cap `0.75` × maxHP (fmov 0.75 + fcmp — khớp BattleViewerDamageData 35%/75%).

Công thức tham chiếu cũ (memory `souls-damage-formula.md`, decompile 4.6.0) khớp khung này — cần verify lại từng multiplier trên dump mới khi port.

## 5. Skill execution — các tầng

- `SettingPrioritySkillData` — build hàng đợi `PrioritySkillData` (priority + sort_value) — thứ tự skill trong turn KHÔNG chỉ theo speed, còn theo priority config
- `BattleLogHero$$SkillExecute` — per-hero thực thi script
- `PreSkillExecute`/`PostSkillExecute` — timing effects trước/sau
- `ActionBefore`/`ActionEnded` — hooks quanh từng action
- `GetActionDataFromKeyOrType` — lấy DataBattleAction theo key/type từ script
- `SkillExecute` chính (0x413ec90, 2179 dòng) có `AesDecrypt`/`ZipDecompress`/`SetSkillData` — **battle log được mã hoá AES+zip** (khớp memory: `_battleLog` base64 entropy 7.99)

## 6. Kết quả decode 7 hệ (v2 26/12)

### 6.1 Speed order — `ResortingList` @0x4143580 ✅
- Sort key chính: `GetStat(4, 0, 0, 0, 0)` — **EStat 4 = Speed base** (mov w1,#0x4)
- Per-hero cache sort fields: `[hero+0x350]` = speed stat; `[hero+0x358]` = **−Position** (scvtf của neg w8 @0xA0) — pos nhỏ sort giá trị lớn → ưu tiên
- Team tie-break: `Team @0x9C` == 1 → hằng `0x40f86a00...` / ngược lại `0x41086a00...` (2 double weight chênh ×2)
- Được gọi ngay đầu `PlayTurn` (bl 0x4143580) — **speed cao hành động trước, cùng speed → pos nhỏ trước**

### 6.2 Damage pipeline — `GetDamage2` @0x40f9d50 ✅ (khung, chi tiết Calculation operands cần khi port)
Thứ tự float ops theo callee:
1. `CalculationSet` — base (ATK × action multiplier)
2. `GetCriticalType` — crit roll
3. `CalculationMultiplyAdd`: `dmg += dmg × rate` (buff +rate: pattern `s9=(s10−s0)×(1−s9)+(s10−s0)`)
4. `CalculationMultiplySub`: `dmg −= dmg × rate` (debuff −rate)
5. `CalculationMultiply`: `dmg ×= rate`
6. `CalculationSet` cap: `dmg = dmg × 0.75` (**damage-cap 75% maxHP** — fmov 0.75)
7. `CalculationMultiplySub` ×3 — damage-reduction của target
8. `CalculationSub`: `dmg −= DEF` (sau penetration: action_penetration/penetration_rate/ignore_defend/cri_ignore_defend đọc thẳng DataBattleAction)
9. `GetTribeCounter` → `CalculationMultiplyAdd [ctr+0x28]` (bonus khắc) / `CalculationMultiplySub [ctr+0x2c]` (giảm bị khắc)
10. `CalculationMultiplyAdd` — crit dmg bonus `(d9−d0)`
11. `fcvtzs` — **floor final** (int)
12. `IsPercentCheck` ×2 — phân biệt %/flat cho các thành phần
13. `CalculationMultiplyDebuffAttk`: `(s0−s8)/(s9−s8)` — interpolation debuff ATK

### 6.3 Energy = **Anger** ✅
- Fields BattleLogHero: `_currentAnger @0x44`, `MaximumAnger @0xAC`, `_currentTurnUseAnger @0x9B`
- `IsAngerEnable @0x40f7964`: mode check `[+0x50]==1` → `currentAnger >= MaximumAnger` → TRUE (active khả dụng); byte `[+0x189]` force flag
- Gain: `ActionAngerAdd/Sub/Change @0x410ade0/0x410abac/0x41106c0` — theo action config ("Gain 5 Energy..." trong skill desc)
- `AngerUse @0x4108de8` — tiêu khi kích active

### 6.4 Target/actor selection — `findAttackHero @0x4146100` ✅
- Iterate team list (get_Item) → `IsAngerEnable` (đủ anger → active) → `IsPet` → `IsActiveEnable`
- Target per đòn lấy từ script `DataBattleTarget` (find_id/find_no) — Behavior gọi đúng script flow

### 6.5 Buff/Effect lifecycle ✅ (khung)
- Fields: `_effectKey @0x8C`, `_effectList List<BattleLogHeroEffect> @0x210`, `_effectEnableList Dict<long,int> @0x218`, `_effectZeroList @0x220`, `_timingLastTargets @0x1F8`, `_timingAllTargets @0x200`
- Per-turn sequence (PlayTurn): `SubEffect_TurnDelete → SubEffect_Provider → ChangeEffect → ApplyEffect → EffectDelete`
- Timing hooks: `IsExistTiming`/`IsEffect` trong Behavior

### 6.6 Heal — `GetResultHealth @0x414c67c` ✅ (khung)
- Compare HP vs maxHP (int fields @+0x20), apply bounded — % maxHP từ action config; `InjuryMaxHealthRate` property trên BattleLogic

### 6.7 Action interpreter — TODO chi tiết
- `BattleLogHero$$SkillExecute` + `ActionBefore/Ended` chưa disasm đầy đủ (map switch action_type) — làm khi có skill scripts dump từ device (từng action_type đối chiếu script thật)

## 7. Data sources cho web tool

| Data | Nguồn | Trạng thái |
|---|---|---|
| Skill scripts (rounds/targets/actions) | `InfoHero.ListNewSkill` runtime dump qua dylib | **cần 1 lần cài** — pattern proven |
| Base stats/tribe | Character table runtime (proven COLS) | ✅ pattern có |
| Skill names/desc | `Language` table (LOC2 chờ test) | đang treo — build đã giao |
| Fan skill desc + statBonus | chiefchief repo 76 hero (heroes.json) | ✅ có |
| Gear/Artifact/Engraving/Mastery configs | runtime tables (TBLS 402 có đủ tên) | cần dump |
| mst↔heroId | Language `Char_<mst>` → tên | đang treo |

## 8. Ghi chú test/tham chiếu trận thật

- `BT POWERS` (BattleLogCreator PowerAlly/PowerEnemy) = power 2 bên trận thật — fixture hiệu chuẩn
- Battle log JSON giữa trận (JL log) có `BattleType/Wave/BattleValue1` + first_unit_info — nguồn đối chiếu turn-by-turn
- Golden set: mỗi trận thật + kết quả W/L → test engine TS

---
*Tạo 26/12 từ scan dump 82C958DF. Mọi address khớp dylib device đang chạy.*

## 9. Pet — unit riêng có energy/skill riêng (26/12)

**Pet là 1 unit battle thật sự** (không chỉ % stats team):

- `BattleLogTeam.HeroList` chứa pet unit (`BattleLogHero.get_IsPet`, `InfoPet @0x20`)
- `BattleLogic$$ResetPetStat @0x4143098` — iterate HeroList, pet → `SetStatBase` từ InfoPet (callees: GetStat/SetStatBase/ResetEffectApplySkill/ResetEffectApplyTiming/ClearMarkingData) — được gọi trong ResortingList trước khi sort
- Pet **tham gia ResortingList/PlayTurn như hero** — sort theo cùng cơ chế (screenshot "acts first": pet position/speed đặc biệt — runtime log `PET pos=1001` — verify khi dump)
- Pet skill scripts: chung pipeline `DataMgr._dataSkill` (DataKey theo pet mst) qua cùng SkillExecute/ActionBefore interpreter

**InfoPet fields (runtime)**:
| Field | Offset | Ý nghĩa |
|---|---|---|
| `_unique` | 0x98 | id instance |
| `_index` | 0xA0 | mst pet id |
| `_grade/_level/_levelMax` | 0xA4/0xAC/0xB0 | mức |
| `_addStats/_newAddStats` | 0xC0/0xC8 | float[] bonus stats (×0.01 trong SetPetRate) |
| `_attribute` | 0xD8 | tribe pet |
| **`_energyActive`** | **0xF0** | ngưỡng kích skill pet |
| **`_energyDefault`** | **0xF4** | energy bắt đầu trận |
| **`_energyAtkAdd/_energyHitAdd`** | **0xF8/0xFC** | gain mỗi lần tấn công/bị đánh |

→ Pet có **energy model riêng** (không dùng Anger của hero): bắt đầu trận đã có `_energyDefault`, tích theo `_energyAtkAdd` (khi pet đánh) + `_energyHitAdd` (khi pet bị đánh), tới `_energyActive` → kích pet skill. Methods: `get_Info_CurrentEnergy/set_Info_CurrentEnergy`, `GetBaseStat/GetMaxBaseStat/GetMaxAddStat`, `GetData()` (DataDynamic row).

**Bảng pet config** (TBLS): BattlePetLevelUpStats (277 buckets — theo level), BattlePetInfo (31), BattlePetMaxLevelStats, BattlePetSkillUnlock — dump device cần cho pet stats per level.

**Trong sim TS**: pet = unit thứ 6 của team, target theo script, kích skill theo energy riêng, stats = Character-family table pet + addStats.

## 10. Rune/Equipment special effects — schema đã lộ, values cần device dump (27/12)

**Chưa có trong engine** — hiện chỉ eqMul thô. Schema thật (InfoItem runtime):

| Field | Offset | Ý nghĩa |
|---|---|---|
| `_equipment_parts` | 0xF8 | slot |
| `_equipment_grade/_level` | 0xFC/0x100 | grade + level |
| `_equipment_attribute` | 0x104 | element rune |
| `_equipment_job` | 0x108 | job restriction |
| `_equipment_rune_echantid` | 0x10C | **enchant id — special effects (mana/x2...)** |
| `_equipment_transcend` | 0x110 | transcend |
| `_equipment_reforging_options` | 0x128 | **List<ValueTuple<int,float>> substats thật (statId, value)** |

- Special effects kiểu "mana/x2" nằm ở **enchant config** — bảng `ItemRuneEnchant` (TBLS có) + key `enchant_option` — chỉ đọc runtime device (IPA mã hoá). Một số effect dạng "% chance hành động X2" có thể là **skill actions gắn rune** → nằm chung `DataMgr._dataSkill` pipeline → dump ListNewSkill sẽ cover nếu enchant gắn script.
- Reforging options = substats chính (statId + giá trị float) — dump cùng InfoHero.ListEquipment.

**Thêm vào P1 dump**: ItemRuneEnchant + ItemEquipment (schema cột) + reforging options per hero.
**Engine TS TODO**: `Unit.runeSlots[]` — mỗi slot {grade, level, attribute, enchantId, substats[]} → stat pipeline cộng substats; special effects (enchant) map sang trigger trong interpreter (action thêm/gain energy/chance double) — decode khi có dump bảng + scripts.
