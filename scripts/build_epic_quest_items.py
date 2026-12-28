#!/usr/bin/env python3
"""Build the offline Epic 1.0 keep-advisor dataset from sourced wiki checklists.

Item names and one-line notes are copied from eqlwiki class epic pages and the
Epic 1.0 Checklist by Zones (fetched 2026-12-28). Related-quest item pages fill
alternate spellings already linked to those quests. Nothing is invented: a name
that is not on those sources is left out.
"""
from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "epic_quest_items.json"
RELATED = ROOT / "data" / "eqlwiki_item_related_quests.json"

CLASSES = [
    "Bard",
    "Beastlord",
    "Berserker",
    "Cleric",
    "Druid",
    "Enchanter",
    "Magician",
    "Monk",
    "Necromancer",
    "Paladin",
    "Ranger",
    "Rogue",
    "Shadow Knight",
    "Shaman",
    "Warrior",
    "Wizard",
]

# Apostrophe marks seen on wiki and in logs.
_APOSTROPHES = "’‘`'ʼ´'"


def name_key(name: str) -> str:
    s = unicodedata.normalize("NFKC", name or "")
    s = s.replace("\xa0", " ").replace("\u200b", "")
    for ch in _APOSTROPHES:
        s = s.replace(ch, "")
    s = s.replace("-", " ")
    s = re.sub(r"[*]+$", "", s)
    s = re.sub(r"\s+", " ", s).strip().casefold()
    return s


def I(name: str, note: str, *, aliases: list[str] | None = None, no_trade: bool | None = None, kind: str = "quest") -> dict:
    row = {"name": name, "note": note, "kind": kind}
    if aliases:
        row["aliases"] = aliases
    if no_trade is True:
        row["no_trade"] = True
    return row


# Each class: epic title, reward names, source URL, verification note, items.
# Beastlord and Berserker epics are EQ Legends / Kunark additions documented on eqlwiki.
EPICS: dict[str, dict] = {
    "Bard": {
        "epic": "Singing Short Sword",
        "quest": "Bard Epic Quest",
        "rewards": ["Singing Short Sword"],
        "source": "https://eqlwiki.com/Bard_Epic_Quest",
        "verified": "eqlwiki Bard Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0.",
        "items": [
            I("Torch of Misty", "Stage 1: Konia Swiftfoot gives this for the page 24 top half.", kind="turn-in"),
            I("Torch of Ro", "Stage 1: Fajio Knejo gives this after the Torch of Misty.", kind="turn-in"),
            I("Torch of Rathe", "Stage 1: Andad Filla gives this after the Torch of Ro.", kind="turn-in"),
            I("Proof of Speed", "Stage 1: Misty Tekcihta gives this after the Torch of Rathe.", kind="turn-in"),
            I("Maestro's Symphony Page 24 Top", "Stage 1 reward. Needed with the other pages and the lute.", aliases=["Maestro's Symphony Page 24 top"], kind="turn-in"),
            I("Solusek Mining Company Invoice", "Stage 2: Baenar Swiftsong gives this after What doll?", kind="turn-in"),
            I("Mechanical Doll", "Stage 2: Marfen Binkdirple gives this for the invoice.", kind="turn-in"),
            I("Note for Baenar", "Stage 2: Serra in Unrest gives this for the Mechanical Doll.", kind="turn-in"),
            I("Note to Maligar", "Stage 2: Baenar gives this after the Note for Baenar.", kind="turn-in"),
            I("Maligar's Head", "Stage 2: loot from Maligar's Enraged Doppleganger.", kind="drop"),
            I("Mahlin's Mystical Bongos", "Stage 2: Baenar gives these for Maligar's Head.", kind="turn-in"),
            I("Maestro's Symphony Page 24 Bottom", "Stage 2 reward. Needed at the final turn-in.", aliases=["Maestro's Symphony Page 24 bottom"], kind="turn-in"),
            I("Onyx Drake Gut", "Stage 3: Blackwing in Rathe Mountains. Pre-loot.", kind="drop"),
            I("Red Wurm Gut", "Stage 3: Nezekezena or Phurzikon in Burning Woods.", kind="drop"),
            I("Chromodrac Gut", "Stage 3: Eldrig the Old in Skyfire Mountains.", kind="drop"),
            I("Maestro's Symphony Page 25", "Stage 3: Kelkim Menkia gives this for the three guts.", kind="turn-in"),
            I("Alluring Horn", "Stage 4: Quag Maelstrom in Ocean of Tears.", kind="drop"),
            I("Note to Forpar Fizfla", "Stage 4: Vedico Windwhisper gives this for the Alluring Horn.", kind="turn-in"),
            I("Forpar's Note to Himself", "Stage 4: Forpar Fizfla gives this for the note.", kind="turn-in"),
            I("Kedge Backbone", "Stage 4: Phinigel Autropos, Kedge Keep raid.", kind="drop"),
            I("Amygdalan Tendril", "Stage 4: Amygdalan warrior or knight in Plane of Fear.", kind="drop"),
            I("Petrified Werewolf Skull", "Stage 4: a Drolvarg warlord in Karnor's Castle.", kind="drop"),
            I("Mystical Lute Head", "Stage 4 combine at Forpar.", kind="combine"),
            I("Red Dragon Scales", "Stage 5 Bard lute body, and Warrior epic. Skyfire chest, Nagafen, or The Hole.", kind="drop"),
            I("White Dragon Scales", "Stage 5: Skyfire raid chest, or Lady Vox.", kind="drop"),
            I("Metal Bits", "Stage 5: smithing or bought. Bard lute body.", kind="vendor"),
            I("Mystical Lute Body", "Stage 5: Forpar gives this for scales and Metal Bits.", kind="combine"),
            I("Undead Dragongut Strings", "Stage 6: Trakanon, Old Sebilis raid.", kind="drop"),
            I("Mystical Lute", "Stage 6: Forpar combines head, body, and strings.", kind="combine"),
            I("Singing Short Sword", "Bard Epic reward from Baldric Slezaf.", kind="reward"),
        ],
    },
    "Beastlord": {
        "epic": "Claw of the Savage Spirit",
        "quest": "Beastlord Epic Quest",
        "rewards": ["Claw of the Savage Spirit (Claw 1)", "Claw of the Savage Spirit (Claw 2)", "Claw of the Savage Spirit"],
        "source": "https://eqlwiki.com/Beastlord_Epic_Quest",
        "verified": "EQ Legends Beastlord Epic, documented on eqlwiki (fetched 2026-12-28). Not a classic EQ 1.0 quest; Beastlords had no Epic 1.0.",
        "items": [
            I("Ancient War Commendation", "Stage 1: Skeletal warlord in Karnor's Castle. Needed before Dumu starts the quest.", no_trade=True, kind="drop"),
            I("Official Seal of the Khati Sha", "Stage 1: Dumu gives this with the Carved Wooden Chest. Scouts hand it back.", kind="turn-in"),
            I("Carved Wooden Chest", "Stage 1 container for the six wrapped totems.", kind="turn-in"),
            I("Totem of the Gorilla", "Stage 2: The Spirit of Rage, Emerald Jungle.", kind="drop"),
            I("Wrapped Gorilla Totem", "Stage 2: Scout Vyrak wraps the gorilla totem.", kind="turn-in"),
            I("Totem of the Ice Bear", "Stage 2: The Icebound Spirit, Permafrost.", kind="drop"),
            I("Wrapped Ice Bear Totem", "Stage 2: Scout Saoirse wraps the ice bear totem.", kind="turn-in"),
            I("Totem of the Spider", "Stage 2: The Spirit of Decay, The Feerrott.", kind="drop"),
            I("Wrapped Spider Totem", "Stage 2: Scout Noglak wraps the spider totem.", kind="turn-in"),
            I("Totem of the Wolf", "Stage 2: The Spirit of Malevolence, Lesser Faydark.", kind="drop"),
            I("Wrapped Wolf Totem", "Stage 2: Scout Rauntiq wraps the wolf totem.", kind="turn-in"),
            I("Totem of the Watcher", "Stage 2: The Spirit of Torment, Stonebrunt Mountains.", kind="drop"),
            I("Wrapped Watcher Totem", "Stage 2: Scout Skogsra wraps the watcher totem.", kind="turn-in"),
            I("Totem of the Alligator", "Stage 2: The Spirit of Sorrow, Swamp of No Hope.", kind="drop"),
            I("Wrapped Alligator Totem", "Stage 2: Scout ODyer wraps the alligator totem.", kind="turn-in"),
            I("Sealed Box of Totems", "Stage 2: combine the six wrapped totems in the chest.", kind="combine"),
            I("Seal of Elder Dumu", "Stage 2: Dumu gives this for the sealed totem box.", kind="turn-in"),
            I("Black Silk Sack", "Stage 3: Scout Shmoj in Timorous Deep.", kind="turn-in"),
            I("Shards of Broken Glass", "Stage 3: each of the six Draz Nurakk's Images. Need six.", aliases=["Shard of Broken Glass"], kind="drop"),
            I("Sack of Broken Glass", "Stage 3: combine six shards in the Black Silk Sack.", kind="combine"),
            I("Note for Zimor", "Stage 3: Dumu gives this for the Sack of Broken Glass.", kind="turn-in"),
            I("Zimor's Receipt", "Stage 4: Librarian Zimor in Cabilis.", kind="turn-in"),
            I("Paqas's Collection Box", "Stage 4: Weapons Master Paqas in Butcherblock.", aliases=["Paqas Collection Box"], kind="turn-in"),
            I("Gem of the Void", "Stage 4: Spectral Champion or Commander in Trakanon's Teeth. Need two.", no_trade=True, kind="drop"),
            I("Chunk of Dense Fungal Padding", "Stage 4: myconids in Old Sebilis.", no_trade=True, kind="drop"),
            I("Shard of Skyiron", "Stage 4: Mighty Golem in City of Mist.", no_trade=True, kind="drop"),
            I("Sealed Collection Box", "Stage 4: combine skyiron, two void gems, and fungal padding.", kind="combine"),
            I("Jagged Claw of Rending", "Stage 4: Paqas gives two of these. Needed to hurt Draz Nurakk.", aliases=["Jagged Claws of Rending"], kind="turn-in"),
            I("Khati Sha Seal of War", "Stage 4-5: Dumu gives this. Keep it for the final box.", kind="turn-in"),
            I("Acrylia Gilded Box", "Stage 4: Dumu gives this for the final combine.", kind="turn-in"),
            I("Draz Nurakk's Head", "Stage 5: loot from Draz Nurakk in Kaesora.", kind="drop"),
            I("Sealed Gilded Wooden Chest", "Stage 5: combine head, seal, and both jagged claws.", kind="combine"),
            I("Claw of the Savage Spirit (Claw 1)", "Beastlord Epic reward.", aliases=["Claw of the Savage Spirit"], kind="reward"),
            I("Claw of the Savage Spirit (Claw 2)", "Beastlord Epic reward. Same in-game name as Claw 1.", aliases=["Claw of the Savage Spirit"], kind="reward"),
        ],
    },
    "Berserker": {
        "epic": "Kerasian Axe of Ire",
        "quest": "Berserker Epic Quest",
        "rewards": ["Kerasian Axe of Ire"],
        "source": "https://eqlwiki.com/Berserker_Epic_Quest",
        "verified": "EQ Legends Berserker Epic, documented on eqlwiki (fetched 2026-12-28). Not a classic EQ 1.0 quest; Berserkers had no Epic 1.0.",
        "items": [
            I("Throwing Axe of the Spirit", "Stage 1: Keras McArik gives this with the Medal of Blood.", kind="turn-in"),
            I("Medal of Blood", "Stage 1 medal. Hand it back with the Bloodbeast Tooth.", kind="turn-in"),
            I("Bore Axes of the Spirit", "Stage 2: Lingering Axefall. Temporary throwing axes.", kind="turn-in"),
            I("Bloodbeast Tooth", "Stage 2: Impervious Bloodbeast in Lake of Ill Omen.", kind="drop"),
            I("McArik-Crafted Bandage", "Stage 2: Keras gives this with the Medal of Mirages.", kind="turn-in"),
            I("Medal of Mirages", "Stage 2 medal. Hand it back with the Image Essence.", kind="turn-in"),
            I("Sealed Note for Mardic", "Stage 3: Keras gives this after I am ready for this challenge.", kind="turn-in"),
            I("Axe of Lost Souls", "Stage 3: Berserker's Image in the sealed room.", aliases=["Berserker`s Image axe"], kind="drop"),
            I("Image Essence", "Stage 3: Mardic Crimsonsteel after the sealed-room fight.", kind="turn-in"),
            I("Medal of Strategy", "Stage 3 medal. Hand it back with the Bone Trinket.", kind="turn-in"),
            I("Note for Treanik", "Stage 4: Keras gives this after I will strategize in battle.", kind="turn-in"),
            I("Treanik's Tarnished Axe", "Stage 4: Praklion of the Cauldron in Dagnor's Cauldron.", kind="drop"),
            I("Bone Trinket", "Stage 4: Treanik Ireblade gives this for the tarnished axe.", kind="turn-in"),
            I("Medal of Fervid Rage", "Stage 4 medal. Hand it back with the Burning Essence.", kind="turn-in"),
            I("Burning Essence of Rage", "Stage 5: Ireblind Imp in Plane of Fear. Pre-loot.", kind="drop"),
            I("Medal of Hunting", "Stage 5 medal. Hand it back with the reagent bag.", kind="turn-in"),
            I("McArik Reagent Satchel", "Stage 6: Keras gives this bag for the hunting combine.", kind="turn-in"),
            I("Decaying Liver", "Stage 6: Disease-Ridden Gorilla in Emerald Jungle.", kind="drop"),
            I("Gnashing Kobold Paw", "Stage 6: Gnashing Kobold in Stonebrunt Mountains.", kind="drop"),
            I("Scent Gland", "Stage 6: Reeking Skunk in Toxxulia Forest. Keras calls it a poison sac.", aliases=["Skunk Scent Gland"], kind="drop"),
            I("Gate Potion", "Stage 6: alchemy, or bought. Combined in the satchel.", kind="vendor"),
            I("Bag of Image Essence Dust", "Stage 6: combine liver, paw, gland, and Gate Potion.", kind="combine"),
            I("Medal of Mastery", "Stage 6 medal. Needed at the final turn-in.", kind="turn-in"),
            I("Maniac's Garbled Tome", "Stage 7: Raving Goblinmaster in Warsliks Woods.", kind="drop"),
            I("Kerasian Axe of Ire", "Berserker Epic reward from Keras McArik.", kind="reward"),
        ],
    },
    "Cleric": {
        "epic": "Water Sprinkler of Nem Ankh",
        "quest": "Cleric Epic Quest",
        "rewards": ["Water Sprinkler of Nem Ankh"],
        "source": "https://eqlwiki.com/Cleric_Epic_Quest",
        "verified": "eqlwiki Cleric Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0.",
        "items": [
            I("Lord Bergurgle's Crown", "Stage 1: Lord Bergurgle in Lake Rathetear. Pre-loot. Wiki says No Trade.", no_trade=True, kind="drop"),
            I("Oil of Fennin Ro", "Stage 1: Shmendrik gives this. Not needed later, but it is a quest item.", kind="turn-in"),
            I("Damaged Goblin Crown", "Stage 1: A Spirit of Flame after Shmendrik dies.", kind="drop"),
            I("Ornate Sea Shell (I)", "Stage 1: Natasha Whitewater gives this for the Damaged Goblin Crown.", aliases=["Ornate Sea Shell"], kind="turn-in"),
            I("Coral Statue of Tarew", "Stage 1: Omat Vastsea gives this for the first shell.", kind="turn-in"),
            I("Blood Soaked Plasmatic Priest Robe", "Stage 1: A Plasmatic Priest in the Temple of Solusek Ro.", kind="drop"),
            I("Orb of Frozen Water", "Stage 1: Omat gives this for the plasmatic robe.", kind="turn-in"),
            I("Lord Gimblox's Signet Ring", "Stage 2: Lord Gimblox in Solusek's Eye. Pre-loot. Wiki says No Trade.", no_trade=True, kind="drop"),
            I("Ornate Sea Shell (II)", "Stage 2: Natasha gives this for Gimblox's ring.", aliases=["Ornate Sea Shell"], kind="turn-in"),
            I("Message to Natasha", "Stage 2: Naxot Deepwater in Burning Woods.", kind="turn-in"),
            I("Sceptre of Ixiblat Fer", "Stage 2: Ixiblat Fer in Burning Woods.", kind="drop"),
            I("Singed Scroll", "Stage 2: Overking Bathezid, Chardok raid. Wiki lists A Singed Scroll.", aliases=["A Singed Scroll"], no_trade=True, kind="drop"),
            I("Orb of Clear Water", "Stage 2: Omat gives this for the sceptre and scroll.", kind="turn-in"),
            I("Shimmering Pearl", "Stage 3: Natasha gives this for the Message to Natasha.", aliases=["Shimmering Pearl*"], kind="turn-in"),
            I("Swirling Pearl", "Stage 3: Zordak Ragefire gives this with the box of bindings.", kind="turn-in"),
            I("Zordak's Box of Bindings", "Stage 3 container for the four Pearlescent Fragments.", kind="turn-in"),
            I("Pearlescent Fragment", "Stage 3: drakes, wurms, and wyverns in Skyfire. Need four.", aliases=["4 Pearlescent Fragments", "Pearlescent Fragments"], no_trade=True, kind="drop"),
            I("Assembled Pearlescent Shard", "Stage 3: combine four fragments in the box.", kind="combine"),
            I("Pearlescent Seal", "Stage 3: Warder Cecilia in Skyfire Mountains.", kind="turn-in"),
            I("Impure Heart of Zordak Ragefire", "Stage 3: Zordakalicus Ragefire.", aliases=["Heart of Zordak Ragefire"], kind="drop"),
            I("Zordak Ragefire's Heart", "Stage 3: combine swirling pearl and seal in the impure heart.", kind="combine"),
            I("Orb of Vapor", "Stage 3: Omat gives this for Zordak Ragefire's Heart.", kind="turn-in"),
            I("Orb of the Triumvirate", "Stage 4: Jhassad Oceanson takes all three orbs.", kind="turn-in"),
            I("Water Sprinkler of Nem Ankh", "Cleric Epic reward from the Avatar of Water.", kind="reward"),
        ],
    },
}


def _shared_faelin() -> list[dict]:
    return [
        I("Worn Note", "Stage 1: Telin Darkforest after I will take action. Shared Druid/Ranger.", aliases=["Worn note"], kind="turn-in"),
        I("Faelin's Ring", "Stage 1: Faelin Bloodbriar in Greater Faydark.", aliases=["Faelin`s Ring"], kind="turn-in"),
        I("Dark Metal Coin", "Stage 1: Giz X`Tin in Kithicor Forest.", kind="turn-in"),
        I("Worn Dark Metal Coin", "Stage 1: Telin returns the coin changed.", kind="turn-in"),
        I("Braided Grass Amulet", "Stage 1: Althele in Eastern Plains of Karana.", kind="turn-in"),
        I("Fleshbound Tome", "Stage 1: Dark Elf Corruptor. Shared Druid/Ranger.", kind="drop"),
        I("Earth Stained Note", "Stage 1: Althele gives this for the tome.", kind="turn-in"),
        I("Shiny Tin Bowl", "Stage 1: Ella Foodcrafter. Keep it; Ranger later hands it in.", aliases=["Shiny tin bowl"], kind="turn-in"),
        I("Chilled Tundra Root", "Stage 2: forage in Everfrost Peaks.", kind="forage"),
        I("Ripened Heartfruit", "Stage 2: forage in Greater Faydark.", kind="forage"),
        I("Speckled Molded Mushroom", "Stage 2: forage in Innothule Swamp.", kind="forage"),
        I("Sweetened Mudroot", "Stage 2: forage in Misty Thicket.", kind="forage"),
        I("Hardened Mixture", "Stage 2: combine the four foraged items in the bowl.", kind="combine"),
        I("Crushed Pot", "Stage 3: Alrik Farsight in Timorous Deep.", kind="turn-in"),
        I("Grocery List", "Stage 3: Farios Elianos in Southern Felwithe.", kind="turn-in"),
        I("Bag of Provisions", "Stage 3: Merchant Nora in Northern Felwithe.", kind="turn-in"),
        I("Receipt", "Stage 3: Farios gives this for the bag of provisions.", kind="turn-in"),
        I("Ancient Pattern", "Stage 3: Alrik gives this for the receipt.", kind="turn-in"),
        I("Rose of Firiona", "Stage 3: forage in Tomar's Terrorfields.", kind="forage"),
        I("Wood Painting", "Stage 3: Merdan Fleetfoot in Surefall Glade.", kind="turn-in"),
        I("Silver Chained Locket", "Stage 3: a human skeleton in Frontier Mountains.", kind="turn-in"),
        I("Platinum Speckled Powder", "Stage 3: Niera Farbreeze in Surefall Glade.", aliases=["Platinum speckled powder"], kind="turn-in"),
        I("Jade Reaver", "Stage 3: a black reaver in City of Mist, or bought.", kind="drop"),
        I("Enchanted Clay", "Stage 3: Kinlo Strongarm in North Kaladim.", kind="turn-in"),
        I("Runecrested Bowl", "Stage 3: pottery combine of pattern, powder, and clay.", kind="combine"),
        I("Softly Glowing Stone", "Stage 4: Ella Foodcrafter.", aliases=["Softly glowing stone"], kind="turn-in"),
        I("Pulsing Green Stone", "Stage 4: Drusella Sathir, Karnor's Castle raid.", kind="drop"),
        I("Warmly Glowing Stone", "Stage 4: Foloal Stormforest in Tomar's Terrorfields.", kind="turn-in"),
    ]


EPICS["Druid"] = {
    "epic": "Nature Walkers Scimitar",
    "quest": "Druid Epic Quest",
    "rewards": ["Nature Walkers Scimitar"],
    "source": "https://eqlwiki.com/Druid_Epic_Quest",
    "verified": "eqlwiki Druid Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0. First four stages are shared with the Ranger epic.",
    "items": _shared_faelin() + [
        I("Chunk of Tundra", "Stage 5: corrupted wooly mammoth in Everfrost.", kind="drop"),
        I("Clean Lakewater", "Stage 5: corrupted shaman in Lake Rathetear.", kind="drop"),
        I("Ancient Rock", "Stage 5: corrupted hill giant in Rathe Mountains.", kind="drop"),
        I("Warm Pulsing Treant Heart", "Stage 5: Withered treant in Northern Karana.", kind="turn-in"),
        I("Cleansed Spirit of Antonica", "Stage 5: Yeka Ias in Southern Karana.", kind="turn-in"),
        I("Kedge Cave Crystals", "Stage 6: corrupted seahorse in Kedge Keep.", kind="drop"),
        I("Ocean of Tears Seavines", "Stage 6: corrupted seafury cyclops.", kind="drop"),
        I("Green Heartwood Branch", "Stage 6: corrupted brownie in Lesser Faydark.", kind="drop"),
        I("Gleaming Unicorn Horn", "Stage 6: Pained Unicorn in Lesser Faydark.", kind="turn-in"),
        I("Cleansed Spirit of Faydwer", "Stage 6: Silox Azrix in Ak'Anon.", kind="turn-in"),
        I("Froglok Essence", "Stage 7: Ulump Pujluk in Swamp of No Hope.", kind="drop"),
        I("Green Tree Bark", "Stage 7: corrupted gorilla in Emerald Jungle.", kind="drop"),
        I("Pure Lakewater", "Stage 7: corrupted barracuda in Lake of Ill Omen.", kind="drop"),
        I("Pod of Seawater", "Stage 7: Faydedar, Lake of Ill Omen raid.", kind="drop"),
        I("Cleansed Spirit of Kunark", "Stage 7: Nekexin Virulence in The Overthere.", kind="turn-in"),
        I("Elaborate Scimitar", "Stage 8: Ella Foodcrafter. Handed in at the end.", kind="turn-in"),
        I("Nature Walkers Scimitar", "Druid Epic reward from Xanuusus.", kind="reward"),
    ],
}

EPICS["Ranger"] = {
    "epic": "Swiftwind and Earthcaller",
    "quest": "Ranger Epic Quest",
    "rewards": ["Swiftwind", "Earthcaller"],
    "source": "https://eqlwiki.com/Ranger_Epic_Quest",
    "verified": "eqlwiki Ranger Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0. First four stages are shared with the Druid epic.",
    "items": _shared_faelin() + [
        I("Ancient Longsword", "Stage 5: Telin Darkforest gives this for the Warmly Glowing Stone.", kind="turn-in"),
        I("Soulbound Hammer", "Stage 5: Jaeil the Insane in The Hole.", kind="drop"),
        I("Dwarven Smiths Hammer", "Stage 5: Mairee Silentone in Erudin Palace.", kind="turn-in"),
        I("Swirling Sphere of Color", "Stage 5: an essence tamer in Plane of Sky.", kind="drop"),
        I("Hammer of the Ancients", "Stage 5: Mairee gives this for the smith hammer and sphere.", kind="turn-in"),
        I("Small bit of Mithril Ore", "Stage 6: Kinlo Strongarm after the Hammer of the Ancients.", kind="turn-in"),
        I("Refined Ancient Sword", "Stage 6: Usbak the Old takes the Ancient Longsword.", kind="turn-in"),
        I("Refined Mithril Blade", "Stage 6: Kinlo gives this for the mithril ore.", kind="turn-in"),
        I("Swiftwind", "Ranger Epic reward from Faelin Bloodbriar.", kind="reward"),
        I("Shattered Emerald of Corruption", "Stage 7: Plane of Hate minibosses.", kind="drop"),
        I("Earthcaller", "Ranger Epic reward from Xanuusus.", kind="reward"),
    ],
}

EPICS["Enchanter"] = {
    "epic": "Staff of the Serpent",
    "quest": "Enchanter Epic Quest",
    "rewards": ["Staff of the Serpent"],
    "source": "https://eqlwiki.com/Enchanter_Epic_Quest",
    "verified": "eqlwiki Enchanter Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0.",
    "items": [
        I("Empty Ink Vial", "Stage 1: Reania Jukle in Qeynos Aqueducts.", kind="turn-in"),
        I("Ink of the Dark", "Stage 1: charmed ghoul scribe in Lower Guk.", kind="turn-in"),
        I("Shining Metallic Robes", "Stage 1 Enchanter and optional Rogue turn-in. Ghoul arch magi, Lower Guk.", kind="drop"),
        I("Mechanical Pen", "Stage 1: Rilgor Plegnog in Ak'Anon.", kind="turn-in"),
        I("Quill", "Stage 1: vendor supply for Chrislin Baker.", aliases=["A Quill"], kind="vendor"),
        I("Piece of Parchment", "Stage 1: vendor supply for Chrislin Baker.", kind="vendor"),
        I("White Paper", "Stage 1: Thrackin Griften in Western Plains of Karana.", kind="drop"),
        I("Copy of Notes", "Stage 1: Stofo Olan gives this for ink, pen, and paper.", kind="turn-in"),
        I("Jeb's Seal", "Stage 1: Jeb Lumsed. Keep it; never hand it back.", kind="turn-in"),
        I("Enchanters Sack", "Ask a master for a sack. Needed for each test and the last combine.", aliases=["Enchanter's Sack"], kind="turn-in"),
        I("Head of a Prince", "Stage 2: Prince Selrach Di'zok, Chardok raid.", kind="drop"),
        I("Chalice of Kings", "Stage 2: Joren Nobleheart in Southern Felwithe.", kind="turn-in"),
        I("Xolion Rod", "Stage 2: Vessel Drozlin in Cabilis.", kind="drop"),
        I("Innoruuk's Word", "Stage 2: Verina Tomb in Neriak Third Gate.", kind="drop"),
        I("Snow Blossoms", "Stage 2: Oggok hand-ins.", kind="turn-in"),
        I("1st Piece of Staff", "Stage 2: Modani Qu`Loni.", aliases=["First Piece of Staff"], kind="turn-in"),
        I("Spoon", "Stage 3: Cazel in Oasis of Marr.", kind="drop"),
        I("The One Key", "Stage 3: ground spawn in The Overthere.", kind="ground"),
        I("Lost Scroll", "Stage 3: ground spawn in Crypt of Dalnir.", kind="ground"),
        I("Charm and Sacrifice", "Stage 3: Plane of Sky quest room table.", kind="ground"),
        I("2nd Piece of Staff", "Stage 3: Mizzle Gepple.", aliases=["Second Piece of Staff"], kind="turn-in"),
        I("Dull Diamond", "Stage 4: Nadia Starfeast after Dull Diamond.", kind="turn-in"),
        I("Dull Sapphire", "Stage 4: Nadia Starfeast.", kind="turn-in"),
        I("Dull Ruby", "Stage 4: Nadia Starfeast.", kind="turn-in"),
        I("Dull Emerald", "Stage 4: Nadia Starfeast.", kind="turn-in"),
        I("Enchanted Diamond", "Stage 4: spectral librarian in Kaesora.", kind="turn-in"),
        I("Enchanted Sapphire", "Stage 4: Felia Goldenwing in Skyfire.", kind="turn-in"),
        I("Enchanted Ruby", "Stage 4: Wraith of Jaxion in City of Mist.", kind="turn-in"),
        I("Enchanted Emerald", "Stage 4: Impaler Tzilug in The Overthere.", kind="turn-in"),
        I("3rd Piece of Staff", "Stage 4: Nadia Starfeast.", aliases=["Third Piece of Staff"], kind="turn-in"),
        I("Head of the Serpent", "Stage 5: Wraith of a Shissir in Plane of Fear.", kind="drop"),
        I("Essence of a Ghost", "Stage 5: The Ghost of Kindle in The Hole.", kind="drop"),
        I("Essence of a Vampire", "Stage 5: a forsaken revenant in Plane of Hate.", kind="drop"),
        I("Sands of the Mystics", "Stage 5: The Tangrin in Field of Bone.", kind="drop"),
        I("4th Piece of Staff", "Stage 5: Polzin Mrid.", aliases=["Fourth Piece of Staff"], kind="turn-in"),
        I("Bundle of Staves", "Stage 6: combine the four pieces in a sack.", kind="combine"),
        I("Staff of the Serpent", "Enchanter Epic reward from Jeb Lumsed.", kind="reward"),
    ],
}

EPICS["Magician"] = {
    "epic": "Orb of Mastery",
    "quest": "Magician Epic Quest",
    "rewards": ["Orb of Mastery"],
    "source": "https://eqlwiki.com/Magician_Epic_Quest",
    "verified": "eqlwiki Magician Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0.",
    "items": [
        I("Token of Mastery", "Optional: Rykas gives this for Jahsohn Ak`sot.", kind="turn-in"),
        I("Torn Page of Magi`kot pg. 1", "Stage 1: enraged dread wolf, Kithicor Forest.", aliases=["Torn Page of Magi'kot pg. 1"], kind="drop"),
        I("Torn Page of Magi`kot pg. 2", "Stage 1: a tentacle terror, Estate of Unrest.", aliases=["Torn Page of Magi'kot pg. 2"], kind="drop"),
        I("Torn Page of Magi`kot pg. 3", "Stage 1: a bloodthirsty ghoul, Lower Guk.", aliases=["Torn Page of Magi'kot pg. 3"], kind="drop"),
        I("Words of Magi`kot", "Stage 1: Jahsohn Ak`sot.", aliases=["Words of Magi'kot"], kind="turn-in"),
        I("Power of Wind", "Stage 1: a gypsy dancer in Mistmoore.", kind="drop"),
        I("Power of Fire", "Stage 1: lava elemental in Solusek's Eye.", kind="drop"),
        I("Power of Water", "Stage 1: a ravener in Kaesora.", kind="drop"),
        I("Power of Earth", "Stage 1: a fairy guard in Lesser Faydark.", kind="drop"),
        I("Power of the Elements", "Stage 1: Walnan in Butcherblock.", kind="turn-in"),
        I("Torn Page of Mastery Earth", "Stage 1: Najena magicians, or alligators in Cazic-Thule.", kind="drop"),
        I("Torn Page of Mastery Fire", "Stage 1: Najena magicians, or alligators in Cazic-Thule.", kind="drop"),
        I("Torn Page of Mastery Water", "Stage 1: Najena magicians, or alligators in Cazic-Thule.", kind="drop"),
        I("Torn Page of Mastery Wind", "Stage 1: Najena magicians, or alligators in Cazic-Thule.", kind="drop"),
        I("Words of Mastery", "Stage 1: Akksstaff in Najena.", kind="turn-in"),
        I("Power of the Orb", "Stage 1: Rykas in Lake Rathetear.", kind="turn-in"),
        I("Torch of the Elements", "Stage 2: Neh`Ashiir in City of Mist.", kind="drop"),
        I("Burning Embers", "Stage 2: Phurzikon, Nezekezena, or Gylton in Burning Woods.", kind="drop"),
        I("Blazing Wand", "Stage 2: Undertow in Kedge Keep.", kind="drop"),
        I("Element of Fire", "Stage 2: Jennus Lyklobar in Skyfire.", kind="turn-in"),
        I("A Shovel", "Stage 3: Najena. Needed for Shovel of Ponz.", kind="drop"),
        I("A Broom", "Stage 3: Najena. Needed for Broom of Trilon.", kind="drop"),
        I("Ruby", "Stage 3: Shovel of Ponz component. Bought or looted.", kind="vendor"),
        I("Gargoyle Eye", "Stage 3: Shovel of Ponz component.", kind="drop"),
        I("Hill Giant Toes", "Stage 3: Shovel of Ponz component.", kind="drop"),
        I("Shovel of Ponz", "Stage 3: Vira in the Temple of Solusek Ro.", kind="turn-in"),
        I("Star Ruby", "Stage 3: Broom of Trilon component.", kind="vendor"),
        I("Griffon Feathers", "Stage 3: Broom of Trilon component.", aliases=["Griffin Feathers"], kind="drop"),
        I("Cyclops Toes", "Stage 3: Broom of Trilon component.", kind="drop"),
        I("Broom of Trilon", "Stage 3: Vira in the Temple of Solusek Ro.", kind="turn-in"),
        I("Staff of Elemental Mastery: Earth", "Stage 3: Magi P`Tasa in Plane of Hate.", kind="drop"),
        I("Dirt of Underfoot", "Stage 3: Slixin Klex in Burning Woods.", kind="drop"),
        I("Element of Earth", "Stage 3: Tiblner Milnik in The Overthere.", kind="turn-in"),
        I("Staff of Elemental Mastery: Water", "Stage 4: Phinigel Autropos, Kedge Keep raid.", kind="drop"),
        I("Tears of Erollisi", "Stage 4: Captain Rottgrime in Karnor's Castle.", kind="drop"),
        I("Rain of Karana", "Stage 4: Tarbul Earthstrider in Eastern Plains of Karana.", kind="drop"),
        I("Element of Water", "Stage 4: Jinalis Andir in Dagnor's Cauldron.", kind="turn-in"),
        I("Crown of Elemental Mastery", "Stage 5: Plane of Sky island 7.", aliases=["Crown Of Elemental Mastery"], kind="drop"),
        I("Elemental Binder", "Stage 5: elementals in The Hole.", kind="drop"),
        I("Pegasus Feather Cloak", "Stage 5: Quillmane, or Keeper of Souls in Plane of Sky.", kind="drop"),
        I("Element of Wind", "Stage 5: Kihun Solstin in Plane of Sky.", kind="turn-in"),
        I("Orb of Mastery", "Magician Epic reward from the Master of Elements.", kind="reward"),
    ],
}

EPICS["Monk"] = {
    "epic": "Celestial Fists",
    "quest": "Monk Epic Quest",
    "rewards": ["Celestial Fists"],
    "source": "https://eqlwiki.com/Monk_Epic_Quest",
    "verified": "eqlwiki Monk Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0. Robe of the Lost Circle can also come from the Whistling Fist subquest.",
    "items": [
        I("Robe of the Lost Circle", "Stage 1: Brother Zephyl or Brother Qwinn, or the Lost Circle subquest. Wiki says No Trade.", no_trade=True, kind="drop"),
        I("A Metal Pipe", "Stage 1: Fi from an iksar betrayer in Chardok, Zan from a drolvarg pawbuster. Two different items share this name.", aliases=["A Metal Pipe (Fi)", "A Metal Pipe (Zan)"], no_trade=True, kind="drop"),
        I("Robe of the Whistling Fists", "Stage 1: Brother Balatin in Dreadlands.", kind="turn-in"),
        I("Immortals", "Stage 2: named creatures in Skyfire Mountains. Wiki says No Trade.", no_trade=True, kind="drop"),
        I("Danl's Reference", "Stage 2: Tomekeeper Danl in Erudin.", kind="turn-in"),
        I("Celestial Fists (book)", "Stage 2: Lheao in Timorous Deep. Keep until Stage 7.", aliases=["Celestial Fists book"], kind="turn-in"),
        I("Charred Scale", "Stage 3: Eejag in Lavastorm.", kind="drop"),
        I("Breath of Gwan", "Stage 4: Gwan in Plane of Sky.", kind="drop"),
        I("Trunt's Head", "Stage 5: Trunt in Mines of Nurga.", kind="drop"),
        I("Eye of Kaiaren", "Stage 6: Astral Projection in The Overthere.", kind="turn-in"),
        I("Demon Fangs", "Stage 6: Xenevorash in Lake of Ill Omen.", kind="drop"),
        I("Book of Celestial Fists", "Stage 7: sane Kaiaren swaps the first book for this.", kind="turn-in"),
        I("Celestial Fists", "Monk Epic reward from the sane Kaiaren.", kind="reward"),
        I("Rare Robe Pattern", "Lost Circle subquest component named on the Monk epic page.", kind="drop"),
        I("The Idol", "Lost Circle subquest: Raster of Guk.", kind="drop"),
    ],
}

EPICS["Necromancer"] = {
    "epic": "Scythe of the Shadowed Soul",
    "quest": "Necromancer Epic Quest",
    "rewards": ["Scythe of the Shadowed Soul"],
    "source": "https://eqlwiki.com/Necromancer_Epic_Quest",
    "verified": "eqlwiki Necromancer Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0.",
    "items": [
        I("Head of Sir Edwin Motte", "Stage 1: Sir Edwin Motte, often East Freeport.", aliases=["The head of Sir Edwin Motte"], kind="drop"),
        I("Symbol of the Apprentice", "Stage 1: Kazen Fecae.", kind="turn-in"),
        I("Twisted Symbol of the Apprentice", "Stage 2: Venenzi Oberzendi.", kind="turn-in"),
        I("Flowing Black Robe", "Stage 2: Najena, or bought.", kind="drop"),
        I("Rolling Stone Moss", "Stage 2: Venenzi gives this for the robe.", kind="turn-in"),
        I("Symbol of the Serpent", "Stage 2: Emkel Kabae.", kind="turn-in"),
        I("Scaled Symbol of the Serpent", "Stage 3: Ssessthrass.", kind="turn-in"),
        I("Manisi Herb", "Stage 3: Grand Herbalist Mak`ha in Chardok.", kind="drop"),
        I("Refined Manisi Herb", "Stage 3: Ssessthrass.", kind="turn-in"),
        I("Symbol of Testing", "Stage 3: Emkel Kabae.", kind="turn-in"),
        I("Symbol of Insanity", "Stage 4: a tortured soul in Lake Rathetear.", kind="drop"),
        I("Drendico's Journal", "Stage 5: Drendico Metalbones. Wiki says his journal.", aliases=["his journal"], kind="turn-in"),
        I("Black Silk Cape", "Stage 5: Keeper of Souls, Plane of Sky island 4.", kind="drop"),
        I("Wind Rune Neza", "Stage 5: Plane of Sky. Need one with the cape.", kind="drop"),
        I("Cloak of Spiroc Feathers", "Stage 5: Drakis Bloodcaster.", kind="turn-in"),
        I("Eye of Innoruuk", "Stage 5: Plane of Hate minibosses.", kind="drop"),
        I("Slime Blood of Cazic-Thule", "Stage 5: Fright, Dread, or Terror in Plane of Fear.", aliases=["Slime Blood of Cazic Thule"], kind="drop"),
        I("Prepared Reagent Box", "Stage 5: Drendico.", kind="turn-in"),
        I("Tome of Instruction", "Stage 5: Kazen Fecae.", kind="turn-in"),
        I("Gkzzallk in a Box", "Stage 5: Gkzzallk in Plane of Sky.", kind="turn-in"),
        I("Scythe of the Shadowed Soul", "Necromancer Epic reward from Kazen Fecae.", kind="reward"),
        I("Twisted Bone Earring", "Named on the Necromancer epic page as loot along the way.", kind="drop"),
        I("Apprentice Ring", "Named on the Necromancer epic page as loot along the way.", kind="drop"),
    ],
}

EPICS["Paladin"] = {
    "epic": "Fiery Defender",
    "quest": "Paladin Epic Quest",
    "rewards": ["Fiery Defender"],
    "source": "https://eqlwiki.com/Paladin_Epic_Quest",
    "verified": "eqlwiki Paladin Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0. SoulFire and Fiery Avenger are prerequisite quests named on that page.",
    "items": [
        I("SoulFire", "Stage 1 prerequisite: Zimel's Blades / SoulFire quest.", kind="turn-in"),
        I("Ghoulbane", "Stage 1 Paladin and Shadow Knight. Froglok shin lord, Upper Guk.", kind="drop"),
        I("Torn, burnt book", "Stage 1: Skyfire raid chest, or Lord Nagafen.", kind="drop"),
        I("Torn, Frost covered book", "Stage 1: Skyfire raid chest, or Lady Vox.", kind="drop"),
        I("Book of Scale", "Stage 1: Rysva To`Biath or Rineval Talyas, 1,000 platinum.", kind="turn-in"),
        I("Miragul's Phylactery", "Stage 1: Oracle of K`Arnon in Ocean of Tears.", kind="turn-in"),
        I("Miragul's Head", "Stage 1: Miragul in Everfrost.", kind="drop"),
        I("Miragul's Robe", "Stage 1: Miragul in Everfrost.", kind="drop"),
        I("Blessing of Nobility", "Stage 1: Inte Akera for SoulFire.", kind="turn-in"),
        I("Blessing of Sacrifice", "Stage 1: Inte Akera for Ghoulbane.", kind="turn-in"),
        I("Fiery Avenger", "Stage 1 reward. Handed in at the end; you do not keep it.", kind="turn-in"),
        I("Tainted Darksteel Breastplate", "Stage 2: thought destroyer or corruptor, Plane of Hate.", kind="drop"),
        I("Tainted Darksteel Sword", "Stage 2: Keeper of the Tombs, The Hole.", kind="drop"),
        I("Tainted Darksteel Shield", "Stage 2: Kirak Vil, Nektulos Forest.", kind="drop"),
        I("Cold Plate of Beef and Bread", "Stage 2: Nella Stonebraids in North Kaladim.", kind="turn-in"),
        I("Pure Crystal", "Stage 2: Jark after the dinner plate.", kind="turn-in"),
        I("Bucket of Water", "Stage 2: peasant woman in West Freeport.", kind="turn-in"),
        I("Bucket of Pure Water", "Stage 2: Joshua in West Freeport.", kind="turn-in"),
        I("Gleaming Crested Shield", "Stage 2: Elia the Pure.", kind="turn-in"),
        I("Gleaming Crested Breastplate", "Stage 2: Reklon Gnallen.", kind="turn-in"),
        I("Gleaming Crested Sword", "Stage 2: Reklon Gnallen.", kind="turn-in"),
        I("Mark of Atonement", "Stage 2: Reklon Gnallen for all three gleaming pieces.", kind="turn-in"),
        I("Fiery Defender", "Paladin Epic reward from Irak Altil.", kind="reward"),
    ],
}

EPICS["Rogue"] = {
    "epic": "Ragebringer",
    "quest": "Rogue Epic Quest",
    "rewards": ["Ragebringer"],
    "source": "https://eqlwiki.com/Rogue_Epic_Quest",
    "verified": "eqlwiki Rogue Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0.",
    "items": [
        I("Stanos' Pouch", "Stage 1: Malka Rale. Optional at level 50+.", kind="turn-in"),
        I("Stained Parchment Top", "Stage 2: pickpocket Founy Jestands in North Kaladim.", kind="pickpocket"),
        I("Stained Parchment Bottom", "Stage 2: pickpocket Tani N`Mar in Neriak Third Gate.", kind="pickpocket"),
        I("Combined Parchment", "Stage 2: Stanos Herkanor.", kind="turn-in"),
        I("Bottle of Milk", "Stage 2: Eldreth needs two unstacked bottles.", aliases=["Bottles of Milk"], kind="vendor"),
        I("Scribbled Parchment", "Stage 2: Eldreth in Lake Rathetear.", kind="turn-in"),
        I("Tattered Parchment", "Stage 2: Yendar Starpyre in Steamfont.", kind="turn-in"),
        I("Book of Souls", "Stage 3: table in Plane of Hate.", kind="ground"),
        I("Translated Parchment", "Stage 3: Renux Herkanor.", kind="drop"),
        I("Jagged Diamond Dagger", "Stage 3: Renux, or Vilnius the Small if it did not drop.", kind="drop"),
        I("Sealed Box", "Stage 4: Stanos Herkanor.", kind="turn-in"),
        I("General's Pouch", "Stage 4: General V`ghera in Kithicor Forest.", kind="drop"),
        I("Cazic Quill", "Stage 4: General V`ghera, or Vilnius if it did not drop.", kind="drop"),
        I("Robe of the Kedge", "Optional Cazic Quill path: Phinigel Autropos.", kind="drop"),
        I("Robe of the Ishva", "Optional Cazic Quill path: The Ishva Mal.", kind="drop"),
        I("Robe of the Oracle", "Optional Cazic Quill path: Oracle of K`Arnon.", kind="drop"),
        I("Fleshripper", "Optional dagger path: Solusek kobold king.", kind="drop"),
        I("Painbringer", "Optional dagger path: kobold champion in Nagafen's Lair.", kind="drop"),
        I("Mithril Two-Handed Sword", "Optional dagger path: froglok king in Lower Guk.", kind="drop"),
        I("Gigantic Zweihander", "Optional dagger path: Karg Icebear in Everfrost.", kind="drop"),
        I("Ragebringer", "Rogue Epic reward from Stanos Herkanor.", kind="reward"),
    ],
}

EPICS["Shadow Knight"] = {
    "epic": "Innoruuk's Curse",
    "quest": "Shadow Knight Epic Quest",
    "rewards": ["Innoruuk's Curse"],
    "source": "https://eqlwiki.com/Shadow_Knight_Epic_Quest",
    "verified": "eqlwiki Shadow Knight Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0. Darkforge armor is a related classic step named on item pages; the current wiki checklist starts at Corrupted Ghoulbane.",
    "items": [
        I("Ghoulbane", "Stage 1 Paladin and Shadow Knight. Froglok shin lord, Upper Guk.", kind="drop"),
        I("Soul Leech, Dark Sword of Blood", "Stage 1: Cazic-Thule, Plane of Fear raid.", kind="drop"),
        I("Blade of Abrogation", "Stage 1: Plane of Sky trash.", kind="drop"),
        I("Drake Spine", "Stage 1: Rharzar in Rathe Mountains.", kind="drop"),
        I("Decrepit Hide", "Stage 1: an ashenbone drake in Plane of Hate.", kind="drop"),
        I("Enchanted Platinum Bar", "Stage 1: enchanter enchants a Platinum Bar.", kind="crafted"),
        I("Platinum Bar", "Stage 1: bought, then enchanted.", kind="vendor"),
        I("Decrepit Sheath", "Stage 1: Teydar in Qeynos Aqueducts.", kind="turn-in"),
        I("Corrupted Ghoulbane", "Stage 1: Duriek Bloodpool in Paineel.", kind="turn-in"),
        I("Soulcase", "Stage 2: Knarthenne Skurl in Toxxulia Forest.", kind="turn-in"),
        I("Cell Key", "Stage 2: a mimic in The Hole.", kind="drop"),
        I("Blood of Kyrenna", "Stage 2: Kyrenna in The Hole.", kind="drop"),
        I("Heart of Kyrenna", "Stage 2: Kyrenna in The Hole.", kind="drop"),
        I("Heart of the Innocent", "Stage 2: combine Heart of Kyrenna in the Soulcase.", kind="combine"),
        I("Dark Shroud", "Stage 2: Marl Kastane in Kerra Isle.", kind="turn-in"),
        I("Head of Glohnor", "Stage 3: Mummy of Glohnor. Wiki also lists Head of Ghlonor.", aliases=["Head of Ghlonor"], kind="drop"),
        I("Glohnor wrappings", "Stage 3: Mummy of Glohnor.", aliases=["Ghlonor wrappings"], kind="drop"),
        I("Head of the Valiant", "Stage 3: Gerot Kastane in Paineel.", kind="turn-in"),
        I("Will of Innoruuk", "Stage 3: Marl Kastane for the wrappings.", kind="turn-in"),
        I("Lhranc's Token", "Stage 4: Lhranc in City of Mist.", kind="turn-in"),
        I("Innoruuk's Curse", "Shadow Knight Epic reward from Marl Kastane.", kind="reward"),
        I("Darkforge Breastplate", "Classic SK epic related armor. Named on eqlwiki item related-quest links.", kind="quest"),
        I("Darkforge Greaves", "Classic SK epic related armor. Named on eqlwiki item related-quest links.", kind="quest"),
        I("Darkforge Helm", "Classic SK epic related armor. Named on eqlwiki item related-quest links.", kind="quest"),
    ],
}

EPICS["Shaman"] = {
    "epic": "Spear of Fate",
    "quest": "Shaman Epic Quest",
    "rewards": ["Spear of Fate"],
    "source": "https://eqlwiki.com/Shaman_Epic_Quest",
    "verified": "eqlwiki Shaman Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0.",
    "items": [
        I("Tiny Gem", "Stage 1: a lesser spirit after the starting kill.", kind="turn-in"),
        I("Opaque Gem", "Stage 2: a greater spirit in North Freeport.", kind="turn-in"),
        I("Broken Arrow", "Stage 3: Ooglyn in Erud's Crossing, after waiting.", kind="turn-in"),
        I("Small Gem", "Stage 3: Ooglyn after the Broken Arrow.", kind="turn-in"),
        I("Envy", "Stage 4: Glaron the Wicked in Rathe Mountains.", kind="drop"),
        I("Woe", "Stage 4: Glaron the Wicked in Rathe Mountains.", kind="drop"),
        I("Marr's Promise", "Stage 4: Tabien the Goodly in Rathe Mountains.", kind="drop"),
        I("Shield of Falsehood", "Stage 4 reward. You keep this.", kind="reward"),
        I("Sparkling Gem", "Stage 4: wandering spirit in Western Karana.", kind="turn-in"),
        I("Black Dire Pelt", "Stage 5: Black Dire in Mistmoore.", kind="drop"),
        I("Black Fur Boots", "Stage 5 reward. You keep these.", kind="reward"),
        I("Personal Diary Page", "Stage 6: City of Mist. One of six booklet pages.", kind="drop"),
        I("Crier's Scroll", "Stage 6: City of Mist. One of six booklet pages.", kind="drop"),
        I("Merchant's Letter", "Stage 6: City of Mist. One of six booklet pages.", kind="drop"),
        I("Written Announcement", "Stage 6: City of Mist. One of six booklet pages.", kind="drop"),
        I("Priest's Diary Page", "Stage 6: City of Mist. One of six booklet pages.", kind="drop"),
        I("Student's Log", "Stage 6: spectral courier in City of Mist stables.", kind="drop"),
        I("Historic Article", "Stage 6: Lord Ghiosk in City of Mist.", kind="drop"),
        I("Head Housekeeper's Log", "Stage 6: Lord Ghiosk in City of Mist.", kind="drop"),
        I("Crusades of the High Scale", "Stage 6: Lord Ghiosk in City of Mist.", kind="drop"),
        I("Icon of the High Scale", "Stage 7: ground spawn in the City of Mist temple.", kind="ground"),
        I("Engraved Ring", "Stage 7: High Scale Kirn in The Hole.", kind="drop"),
        I("Neh`Ashiir's Diary", "Stage 7: Neh`Ashiir in City of Mist.", aliases=["Neh'Ashiir's Diary"], kind="drop"),
        I("Child's Tear", "Stage 8: Iksar Broodling after Fright, Dread, or Terror.", kind="drop"),
        I("Iksar Scale", "Stage 8: Lord Rak`Ashiir in City of Mist.", kind="drop"),
        I("Spear of Fate", "Shaman Epic reward from the pond Spirit Sentinel.", kind="reward"),
    ],
}

EPICS["Warrior"] = {
    "epic": "Jagged Blade of War",
    "quest": "Warrior Epic Quest",
    "rewards": ["Jagged Blade of War", "Blade of Strategy", "Blade of Tactics"],
    "source": "https://eqlwiki.com/Warrior_Epic_Quest",
    "verified": "eqlwiki Warrior Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0. The final combine gives all three blades.",
    "items": [
        I("Unjeweled Dragon Head Hilt", "Stage 1: ground spawn on the Lake Rathetear floor.", kind="ground"),
        I("Diamond", "Stage 1: hilt gem. Bought or looted.", kind="vendor"),
        I("Jacinth", "Stage 1: hilt gem. Bought or looted.", kind="vendor"),
        I("Black Sapphire", "Stage 1: hilt gem. Bought or looted.", kind="vendor"),
        I("Jeweled Dragon Head Hilt", "Stage 1: Wenden Blackhammer.", kind="turn-in"),
        I("Severely Damaged Dragon Head Hilt", "Stage 2: chessboard in Timorous Deep.", kind="ground"),
        I("Giant Sized Monocle", "Stage 2: a mountain giant patriarch in Dreadlands.", kind="drop"),
        I("Rejesiam Ore", "Stage 2: Mentrax Mountainbone in Frontier Mountains.", kind="turn-in"),
        I("Ball of Everliving Golem", "Stage 2: Fright, Dread, or Terror in Plane of Fear.", kind="drop"),
        I("Finely Crafted Dragon Head Hilt", "Stage 2: Wenden Blackhammer.", kind="turn-in"),
        I("Ancient Sword Blade", "Stage 3: Denken Strongpick, or the trade.", kind="drop"),
        I("Ancient Blade", "Stage 3: Queen Velazul Di`zok, Chardok raid.", kind="drop"),
        I("Keg of Vox Tail Ale", "Stage 3 optional trade for the Ancient Sword Blade.", aliases=["Keg of Vox Tail Ale"], kind="vendor"),
        I("Block of Permafrost", "Stage 3 optional trade: ice giants in Permafrost.", kind="drop"),
        I("Rebreather", "Stage 3 optional trade. Need two.", kind="crafted"),
        I("Wax Sealed Note", "Stage 4: Kargek Redblade after What favor?", kind="turn-in"),
        I("Tiny Lute", "Stage 4: Oknoggin Stonesmacker in The Feerrott.", kind="turn-in"),
        I("Redblade's Legacy", "Stage 4: Kargek gives this for the Tiny Lute.", kind="turn-in"),
        I("Totem of the Freezing War", "Stage 4: Tenal Redblade.", kind="turn-in"),
        I("Heart of Frost", "Stage 4: goblin wizards in Permafrost.", kind="drop"),
        I("Totem of Fiery War", "Stage 4: Tenal after the Heart of Frost.", kind="turn-in"),
        I("Red Dragon Scales", "Stage 4 Warrior and Bard. Skyfire chest, Nagafen, or The Hole.", kind="drop"),
        I("Green Dragon Scales", "Stage 4: Skyfire raid chest, or Hoshkar.", kind="drop"),
        I("Mark of the Sword", "Stage 4: Tenal after the scales.", kind="turn-in"),
        I("Hand of the Maestro", "Stage 4: Maestro of Rancor, Plane of Hate raid.", kind="drop"),
        I("Tenal's note to Kargek", "Stage 4: Tenal after the Maestro's hand.", aliases=["Tenal`s note to Kargek"], kind="turn-in"),
        I("Spiroc Wingblade", "Stage 4: The Spiroc Lord, Plane of Sky.", kind="drop"),
        I("Red Scabbard", "Stage 4: Kargek Redblade. Final combine container.", kind="turn-in"),
        I("Jagged Blade of War", "Warrior Epic reward.", kind="reward"),
        I("Blade of Tactics", "Warrior Epic reward, given with the other two blades.", kind="reward"),
        I("Blade of Strategy", "Warrior Epic reward, given with the other two blades.", kind="reward"),
    ],
}

EPICS["Wizard"] = {
    "epic": "Staff of the Four",
    "quest": "Wizard Epic Quest",
    "rewards": ["Staff of the Four"],
    "source": "https://eqlwiki.com/Wizard_Epic_Quest",
    "verified": "eqlwiki Wizard Epic Quest checklist, fetched 2026-12-28. Matches classic EQ Epic 1.0.",
    "items": [
        I("Note to Camin", "Stage 1: Solomen in the Temple of Solusek Ro.", kind="turn-in"),
        I("Ro's Breath", "Stage 1: bought from Dargon in Halas. Wiki says No Trade pre-loot after the staff drops.", aliases=["Ro`s Breath"], kind="vendor"),
        I("Arantir's Ring", "Stage 1: hail Arantir Karondor. Wiki says a different ring comes back from Challice.", kind="turn-in"),
        I("Note from Arantir", "Stage 1: Arantir after Who is the gnome?", kind="turn-in"),
        I("Golem Sprocket", "Stage 2: Kandin Firepot after What oil?", kind="turn-in"),
        I("Green Oil", "Stage 2: an enraged golem in Plane of Fear.", kind="drop"),
        I("Staff of Gabstik", "Stage 2: Kandin Firepot.", kind="turn-in"),
        I("Note to Arantir", "Stage 2: Kandin gives this with the staff.", kind="turn-in"),
        I("Blue Crystal Staff", "Stage 3: Phinigel Autropos, Kedge Keep raid. Wiki says No Trade.", no_trade=True, kind="drop"),
        I("Gnarled Staff", "Stage 3: Drusella Sathir, Karnor's Castle raid. Wiki says No Trade.", no_trade=True, kind="drop"),
        I("Magically Sealed Bag", "Stage 3: Arantir takes the three staves.", kind="turn-in"),
        I("Staff of the Four", "Wizard Epic reward from Solomen.", kind="reward"),
    ],
}


QUEST_TO_CLASS = {EPICS[cls]["quest"]: cls for cls in CLASSES}


def merge_related(classes: dict) -> None:
    if not RELATED.is_file():
        return
    data = json.loads(RELATED.read_text(encoding="utf-8"))
    items = data.get("items") or {}
    for item_name, links in items.items():
        if not isinstance(links, list):
            continue
        for link in links:
            quest = (link.get("name") or "").strip()
            cls = QUEST_TO_CLASS.get(quest)
            if not cls:
                continue
            bucket = classes[cls]["items"]
            keys = {name_key(row["name"]) for row in bucket}
            for row in bucket:
                for alias in row.get("aliases") or []:
                    keys.add(name_key(alias))
            key = name_key(item_name)
            if not key or key in keys:
                # Keep the related-quest spelling as an alias when it differs.
                for row in bucket:
                    names = [row["name"], *(row.get("aliases") or [])]
                    if any(name_key(n) == key for n in names) and item_name not in names:
                        row.setdefault("aliases", []).append(item_name)
                continue
            bucket.append({
                "name": item_name.rstrip("*").strip() or item_name,
                "note": f"Listed on the eqlwiki item page as related to {quest}.",
                "kind": "quest",
                "source": "eqlwiki item related-quests",
            })


def build() -> dict:
    missing = [cls for cls in CLASSES if cls not in EPICS]
    if missing:
        raise SystemExit(f"missing classes: {missing}")
    classes = {}
    for cls in CLASSES:
        spec = EPICS[cls]
        items = []
        seen = set()
        for row in spec["items"]:
            key = name_key(row["name"])
            if not key or key in seen:
                continue
            seen.add(key)
            items.append(row)
        classes[cls] = {
            "class": cls,
            "epic": spec["epic"],
            "quest": spec["quest"],
            "rewards": spec["rewards"],
            "source": spec["source"],
            "verified": spec["verified"],
            "items": items,
        }
    merge_related(classes)
    counts = {cls: len(classes[cls]["items"]) for cls in CLASSES}
    return {
        "license": "CC BY-SA",
        "attribution": (
            "Epic quest item names and step notes from the EverQuest Legends Wiki "
            "(eqlwiki.com) class epic pages and Epic 1.0 Checklist by Zones, used under CC BY-SA 4.0. "
            "Beastlord and Berserker epics are EQ Legends additions documented on those pages."
        ),
        "fetched": "2026-12-28",
        "sources": [
            "https://eqlwiki.com/Class_Epic_Quest_List",
            "https://eqlwiki.com/Epic_1.0_Checklist_by_Zones",
            "https://eqlegendstools.com/epic-quests/",
        ],
        "classes": classes,
        "counts": counts,
        "item_count": sum(counts.values()),
    }


def main() -> int:
    payload = build()
    OUT.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {OUT} ({payload['item_count']} items)")
    for cls, n in payload["counts"].items():
        print(f"  {cls}: {n}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
