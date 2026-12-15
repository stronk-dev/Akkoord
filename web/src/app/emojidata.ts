// A compact emoji set for the chat picker, bundled (no CDN, no requests).
// One line per emoji: "<emoji> <shortcode> <English keywords> | <Dutch keywords>".
// Shortcodes follow the common Slack / GitHub names. Native Unicode only:
// the device draws them. Searched by emoji.ts.

export const CATEGORIES: [id: string, label: string, data: string][] = [
  ['smileys', 'Smileys', `
😀 grinning smile happy | lach blij
😃 smiley smile happy | lach blij
😄 smile happy joy | lach blij
😁 grin smile teeth | grijns lach
😆 laughing satisfied haha | lachen haha
😅 sweat_smile relief phew | zweet opgelucht
🤣 rofl rolling laughing | rollen lachen
😂 joy tears laughing | tranen lachen
🙂 slightly_smiling_face smile | glimlach
🙃 upside_down_face silly | ondersteboven
😉 wink | knipoog
😊 blush smile happy | bloos blij
😇 innocent angel halo | engel onschuldig
🥰 smiling_face_with_three_hearts love | verliefd liefde
😍 heart_eyes love crush | verliefd hartjesogen
🤩 star_struck wow star | sterren wow
😘 kissing_heart kiss | kus
😋 yum tasty | lekker smullen
😛 stuck_out_tongue tongue | tong
😜 stuck_out_tongue_winking_eye crazy | tong knipoog gek
🤪 zany_face crazy | gek
🤑 money_mouth_face money rich | geld rijk
🤗 hugs hug | knuffel
🤭 hand_over_mouth oops giggle | giechel oeps
🤫 shushing_face quiet secret | stil geheim
🤔 thinking hmm | denken hmm
🤐 zipper_mouth_face secret | rits mond dicht
🤨 raised_eyebrow skeptical | wenkbrauw twijfel
😐 neutral_face meh | neutraal
😑 expressionless blank | uitdrukkingsloos
😶 no_mouth speechless | sprakeloos
😏 smirk smug | grijns zelfvoldaan
😒 unamused meh | ongeinteresseerd
🙄 roll_eyes eyeroll | ogen rollen
😬 grimacing awkward | ongemakkelijk
😌 relieved calm | opgelucht rustig
😔 pensive sad | somber
😪 sleepy tired | slaperig moe
😴 sleeping zzz | slapen
😷 mask sick | ziek mondkapje
🤒 face_with_thermometer sick fever | ziek koorts
🤢 nauseated_face sick | misselijk
🤧 sneezing_face cold | niezen verkoudheid
🥵 hot_face heat sweat | heet warm
🥶 cold_face freezing | koud ijskoud
🥴 woozy_face dizzy drunk | duizelig dronken
🤯 exploding_head mind_blown | ontploft hoofd
🤠 cowboy_hat_face cowboy country | cowboy
🥳 partying_face party celebrate | feest
😎 sunglasses cool | cool zonnebril
🤓 nerd_face geek | nerd
🧐 monocle_face inspect | monocle onderzoek
😕 confused | verward
😟 worried | bezorgd
🙁 slightly_frowning_face sad | verdrietig
😮 open_mouth wow surprised | verbaasd wow
😯 hushed surprised | verrast
😲 astonished shocked | geschokt
😳 flushed embarrassed | blozen
🥺 pleading_face puppy please | smekend alsjeblieft
😦 frowning | fronsen
😨 fearful scared | bang
😰 cold_sweat anxious | nerveus
😢 cry sad tear | huilen traan
😭 sob crying | huilen snikken
😱 scream fear | schreeuw angst
😖 confounded | verward
😣 persevere | doorzetten
😞 disappointed | teleurgesteld
😓 sweat | zweet
😩 weary tired | moe uitgeput
😫 tired_face exhausted | uitgeput
🥱 yawning_face bored | gapen verveeld
😤 triumph huffing | snuiven
😡 rage angry | woedend boos
😠 angry mad | boos
🤬 cursing_face swearing | vloeken
😈 smiling_imp devil | duivel
💀 skull dead | dood schedel
💩 poop | poep
🤡 clown_face clown | clown
👻 ghost boo | spook
👽 alien | buitenaards
🤖 robot | robot
😺 smiley_cat cat | kat poes
🙈 see_no_evil monkey | aap niet kijken
🙉 hear_no_evil monkey | aap niet horen
🙊 speak_no_evil monkey | aap niet zeggen
`],
  ['people', 'Mensen en gebaren', `
👍 +1 thumbsup thumbs up yes ok like | duim omhoog ja goed
👎 -1 thumbsdown thumbs down no | duim omlaag nee
👌 ok_hand ok perfect | oke prima
🤌 pinched_fingers italian | vingers
✌️ v victory peace | vrede overwinning
🤞 crossed_fingers luck hope | duimen geluk
🤟 love_you_gesture | hou van je
🤘 metal rock horns | rock metal hoorns
🤙 call_me_hand shaka | bel me
👈 point_left left | links wijzen
👉 point_right right | rechts wijzen
👆 point_up_2 up | omhoog wijzen
👇 point_down down | omlaag wijzen
☝️ point_up | wijsvinger
✋ raised_hand hand stop | hand stop
🖐️ raised_hand_with_fingers_splayed hand | hand
👋 wave hello bye hi | zwaaien hoi doei
🤚 raised_back_of_hand | hand
👏 clap applause bravo | klappen applaus
🙌 raised_hands hooray celebrate | hoera juichen
👐 open_hands | open handen
🤲 palms_up_together | handpalmen
🤝 handshake deal agree | handdruk afspraak
🙏 pray please thanks | bidden alsjeblieft dank
✍️ writing_hand write | schrijven
💪 muscle strong flex | spier sterk
🫶 heart_hands love | hartjeshanden liefde
👀 eyes look see | ogen kijken
👂 ear listen hear | oor luisteren
👃 nose smell | neus ruiken
🧠 brain smart | brein slim
👄 lips mouth | lippen mond
👶 baby | baby
🧒 child kid | kind
👩 woman | vrouw
👨 man | man
🧑 adult person | persoon
👵 older_woman granny | oma
👴 older_man grandpa | opa
🧑‍🎤 singer star rock | zanger zangeres
👩‍🎤 woman_singer | zangeres
👨‍🎤 man_singer | zanger
🧑‍🎨 artist painter | kunstenaar
🧑‍💻 technologist laptop coder | programmeur computer
🧑‍🍳 cook chef | kok
🕺 man_dancing dance disco | dansen disco
💃 dancer dance | dansen danseres
👯 dancers party | dansers feest
🚶 walking walk | lopen wandelen
🏃 runner running late | rennen haast
🧍 standing_person | staan
🤷 shrug dunno | schouders weet niet
🤦 facepalm | facepalm zucht
🙋 raising_hand me volunteer | ik hand opsteken
🙆 ok_woman ok | oke
🙅 no_good no | nee
💁 information_desk_person | info
🙇 bow sorry | buigen sorry
👪 family | gezin familie
`],
  ['nature', 'Dieren en natuur', `
🐶 dog puppy | hond puppy
🐱 cat kitten | kat poes
🐭 mouse | muis
🐰 rabbit bunny | konijn
🦊 fox_face fox | vos
🐻 bear | beer
🐼 panda_face panda | panda
🐨 koala | koala
🐯 tiger | tijger
🦁 lion | leeuw
🐮 cow | koe
🐷 pig | varken
🐸 frog | kikker
🐵 monkey_face monkey | aap
🐔 chicken | kip
🐧 penguin | pinguin
🐦 bird | vogel
🦆 duck | eend
🦉 owl night | uil
🐴 horse | paard
🦄 unicorn magic | eenhoorn
🐝 bee honeybee | bij
🦋 butterfly | vlinder
🐌 snail slow | slak traag
🐢 turtle slow | schildpad traag
🐍 snake | slang
🐙 octopus | octopus
🐟 fish | vis
🐬 dolphin | dolfijn
🐳 whale | walvis
🦈 shark | haai
🌸 cherry_blossom flower | bloesem bloem
🌹 rose flower | roos bloem
🌻 sunflower | zonnebloem
🌷 tulip | tulp
🌱 seedling grow new | kiemplant groei
🌲 evergreen_tree tree | boom den
🌳 deciduous_tree tree | boom
🌵 cactus | cactus
🍀 four_leaf_clover luck | klavertje vier geluk
🍁 maple_leaf autumn fall | herfst blad
🔥 fire hot lit | vuur heet brand
💧 droplet water | druppel water
🌊 ocean wave sea | golf zee
☀️ sunny sun | zon zonnig
🌤️ sun_behind_small_cloud | zonnig wolk
☁️ cloud | wolk
🌧️ rain | regen
⛈️ thunder_cloud_and_rain storm | onweer storm
❄️ snowflake snow cold | sneeuw koud
⛄ snowman winter | sneeuwpop
🌈 rainbow | regenboog
⚡ zap lightning energy | bliksem energie
🌙 crescent_moon moon night | maan nacht
⭐ star | ster
🌟 star2 glowing | ster schitterend
✨ sparkles magic shiny | glitter magie
💫 dizzy star | duizelig ster
🌍 earth_africa world globe | wereld aarde
`],
  ['food', 'Eten en drinken', `
🍏 green_apple apple | appel groen
🍎 apple red | appel
🍐 pear | peer
🍊 tangerine orange | mandarijn sinaasappel
🍋 lemon | citroen
🍌 banana | banaan
🍉 watermelon | watermeloen
🍇 grapes | druiven
🍓 strawberry | aardbei
🍒 cherries | kersen
🍑 peach | perzik
🥑 avocado | avocado
🍅 tomato | tomaat
🥕 carrot | wortel
🌽 corn | mais
🥦 broccoli | broccoli
🥐 croissant | croissant
🍞 bread | brood
🧀 cheese | kaas
🥚 egg | ei
🍳 fried_egg cooking | bakken ei
🥞 pancakes | pannenkoeken
🥓 bacon | spek
🍔 hamburger burger | hamburger
🍟 fries | patat friet
🍕 pizza | pizza
🌭 hotdog | hotdog
🥪 sandwich | broodje
🌮 taco | taco
🍝 spaghetti pasta | pasta spaghetti
🍜 ramen noodles | noedels
🍣 sushi | sushi
🍰 cake | taart gebak
🎂 birthday cake | verjaardag taart
🧁 cupcake | cupcake
🍪 cookie | koekje
🍫 chocolate_bar | chocola
🍬 candy | snoep
🍿 popcorn movie | popcorn film
🍦 icecream | ijsje
☕ coffee | koffie
🍵 tea | thee
🥤 cup_with_straw soda | frisdrank
🍺 beer | bier biertje
🍻 beers cheers | proost bier
🥂 clinking_glasses cheers | proost
🍷 wine_glass wine | wijn
🥃 tumbler_glass whisky | whisky
🍸 cocktail | cocktail
🍾 champagne celebrate | champagne
🧃 beverage_box juice | sap
`],
  ['music', 'Muziek en activiteit', `
🎵 musical_note music note | noot muziek
🎶 notes music melody | noten muziek melodie
🎼 musical_score sheet | partituur bladmuziek
🎤 microphone sing karaoke | microfoon zingen
🎧 headphones listen | koptelefoon luisteren
🎸 guitar | gitaar
🪕 banjo | banjo
🎹 musical_keyboard piano keys | piano toetsen keyboard
🎷 saxophone sax | saxofoon sax
🎺 trumpet | trompet
🪗 accordion | accordeon
🎻 violin | viool
🥁 drum drums | drum trommel
🪘 long_drum conga | conga trommel
🪈 flute | fluit
📯 postal_horn horn | hoorn
🔔 bell | bel
🎙️ studio_microphone podcast record | studio microfoon opnemen
📻 radio | radio
🔊 loud_sound volume speaker | luid volume
🔇 mute silent | stil geluid uit
📢 loudspeaker announce | omroepen
🎚️ level_slider mixer | schuif mengpaneel
🎛️ control_knobs | knoppen
🎬 clapper film | film
🎭 performing_arts theater | theater
🎨 art palette | kunst
🎪 circus_tent | circus
🎟️ admission_tickets ticket | kaartje ticket
🎫 ticket | ticket
🏆 trophy win | trofee winnen
🥇 first_place_medal gold | goud eerste
🏅 medal | medaille
🎯 dart target bullseye | doel roos
🎲 game_die dice | dobbelsteen
🎮 video_game game | spel game
⚽ soccer football | voetbal
🏀 basketball | basketbal
🎾 tennis | tennis
🚴 bicyclist cycling | fietsen
🏊 swimmer swim | zwemmen
🧘 yoga zen | yoga
🎉 tada party celebrate hooray | feest hoera
🎊 confetti_ball party | confetti
🎈 balloon party | ballon
🎁 gift present | cadeau
🎄 christmas_tree xmas | kerstboom kerst
🎃 jack_o_lantern halloween | pompoen
🎆 fireworks | vuurwerk
`],
  ['travel', 'Reizen en plaatsen', `
🚗 car | auto
🚐 minibus van | busje
🚌 bus | bus
🚚 truck moving | vrachtwagen
🚲 bike bicycle | fiets
🛴 scooter | step
🚆 train | trein
🚇 metro | metro
✈️ airplane plane flight | vliegtuig
🚀 rocket launch | raket lancering
🚢 ship boat | schip boot
⛽ fuelpump gas | tankstation
🚦 traffic_light | stoplicht
🚧 construction work | werk in uitvoering
🗺️ world_map map | kaart wereldkaart
📍 round_pushpin location pin | locatie speld
🏠 house home | huis thuis
🏡 house_with_garden | huis tuin
🏢 office | kantoor
🏟️ stadium | stadion
🏛️ classical_building | gebouw
⛪ church | kerk
🏰 castle | kasteel
🎡 ferris_wheel | reuzenrad
🏖️ beach_umbrella beach | strand
🏕️ camping | kamperen
⛺ tent | tent
🌃 night_with_stars city night | stad nacht
🌅 sunrise | zonsopgang
🌄 sunrise_over_mountains | bergen zonsopgang
⏰ alarm_clock | wekker
⏱️ stopwatch | stopwatch
⌛ hourglass time | zandloper tijd
🕐 clock1 time | klok tijd
📅 date calendar | datum kalender
🗓️ spiral_calendar | agenda kalender
`],
  ['objects', 'Voorwerpen', `
📱 iphone phone mobile | telefoon mobiel
💻 computer laptop | laptop computer
🖥️ desktop_computer | computer
⌨️ keyboard | toetsenbord
🖨️ printer print | printer afdrukken
📷 camera photo | camera foto
📸 camera_flash photo | foto flits
🎥 movie_camera video | filmcamera video
📺 tv | tv televisie
🔋 battery | batterij
🔌 electric_plug plug | stekker
💡 bulb idea | lamp idee
🔦 flashlight | zaklamp
🕯️ candle | kaars
📚 books | boeken
📖 book open_book | boek
📝 memo note write | notitie memo
✏️ pencil2 pencil | potlood
🖊️ pen | pen
📎 paperclip | paperclip
📌 pushpin pin | punaise
📋 clipboard | klembord
📁 file_folder folder | map
📦 package box | pakket doos
✉️ email envelope mail | mail envelop
📮 postbox | brievenbus
🔒 lock locked | slot op slot
🔓 unlock | open slot
🔑 key | sleutel
🔨 hammer tool | hamer
🔧 wrench tool fix | moersleutel repareren
🪛 screwdriver | schroevendraaier
⚙️ gear settings | tandwiel instellingen
🧰 toolbox | gereedschapskist
🧲 magnet | magneet
💰 moneybag money | geld zak
💶 euro money | euro geld
💳 credit_card card | pinpas
🧾 receipt | bon
🛒 shopping_cart | winkelwagen
👕 shirt tshirt merch | shirt merch
👟 sneaker shoe | schoen
🎒 school_satchel bag | rugzak tas
👓 eyeglasses glasses | bril
🕶️ dark_sunglasses | zonnebril
💊 pill | pil
🩹 adhesive_bandage | pleister
🧻 roll_of_paper | wc-papier
🚪 door | deur
🛏️ bed | bed
🛋️ couch_and_lamp sofa | bank
🗑️ wastebasket trash | prullenbak
`],
  ['symbols', 'Symbolen', `
❤️ heart love | hart liefde
🧡 orange_heart | oranje hart
💛 yellow_heart | geel hart
💚 green_heart | groen hart
💙 blue_heart | blauw hart
💜 purple_heart | paars hart
🖤 black_heart | zwart hart
🤍 white_heart | wit hart
💔 broken_heart | gebroken hart
❤️‍🔥 heart_on_fire | hart in vuur
💕 two_hearts love | hartjes
💖 sparkling_heart | glinsterend hart
💯 100 hundred perfect | honderd perfect
✅ white_check_mark done check yes | gedaan klaar vinkje
☑️ ballot_box_with_check check | vinkje
✔️ heavy_check_mark check | vinkje
❌ x no wrong | fout nee kruis
❎ negative_squared_cross_mark | kruis
❓ question | vraag vraagteken
❔ grey_question | vraag
❗ exclamation important | uitroepteken belangrijk
‼️ bangbang | uitroeptekens
⚠️ warning | waarschuwing let op
🚫 no_entry_sign forbidden | verboden
⛔ no_entry | verboden
🆗 ok | oke
🆕 new | nieuw
🆒 cool | cool
🔴 red_circle | rood
🟠 orange_circle | oranje
🟡 yellow_circle | geel
🟢 green_circle | groen
🔵 large_blue_circle | blauw
🟣 purple_circle | paars
⚫ black_circle | zwart
⚪ white_circle | wit
🔺 small_red_triangle up | omhoog driehoek
🔻 small_red_triangle_down down | omlaag driehoek
➕ heavy_plus_sign plus add | plus erbij
➖ heavy_minus_sign minus | min
✖️ heavy_multiplication_x times | keer
➗ heavy_division_sign | delen
♾️ infinity | oneindig
🔁 repeat loop | herhalen
🔂 repeat_one | herhaal een
▶️ arrow_forward play | afspelen
⏸️ pause_button pause | pauze
⏹️ stop_button stop | stop
⏺️ record_button record | opnemen
⏩ fast_forward | vooruitspoelen
⏪ rewind | terugspoelen
⏭️ next_track_button | volgende
⏮️ previous_track_button | vorige
🔀 twisted_rightwards_arrows shuffle | shuffle willekeurig
⬆️ arrow_up up | pijl omhoog
⬇️ arrow_down down | pijl omlaag
⬅️ arrow_left left | pijl links
➡️ arrow_right right | pijl rechts
↩️ leftwards_arrow_with_hook back | terug
🔄 arrows_counterclockwise refresh | verversen
🎦 cinema | bioscoop
♻️ recycle | recyclen
🔞 underage | 18
💤 zzz sleep | slapen
💬 speech_balloon chat | praatwolk chat
💭 thought_balloon thought | gedachte
🗯️ right_anger_bubble | boos
🔈 speaker sound | geluid
📣 mega megaphone | megafoon
🔗 link | link
#️⃣ hash number | hekje
1️⃣ one | een
2️⃣ two | twee
3️⃣ three | drie
4️⃣ four | vier
5️⃣ five | vijf
🔟 keycap_ten ten | tien
🆘 sos help | hulp
`],
  ['flags', 'Vlaggen', `
🏁 checkered_flag finish | finish vlag
🚩 triangular_flag_on_post flag | vlag
🏳️ white_flag | witte vlag
🏴 black_flag | zwarte vlag
🏳️‍🌈 rainbow_flag pride | regenboogvlag
🇳🇱 nl netherlands dutch holland | nederland nederlands
🇧🇪 be belgium | belgie
🇩🇪 de germany | duitsland
🇫🇷 fr france | frankrijk
🇬🇧 gb uk britain | engeland
🇺🇸 us usa america | amerika
🇪🇸 es spain | spanje
🇮🇹 it italy | italie
🇪🇺 eu europe | europa
`],
];
