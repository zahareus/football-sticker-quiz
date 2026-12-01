-- Distribute the 4783 archive stickers between the 21 virtual authors (VIRTUAL-AUTHORS.md §3).
-- Travellers by stickers.city_slug, fans (no city) by clubs.country; Germany split by the club's town (state).
-- One transaction: touches only approved rows with author_id NULL, raises unless exactly 4783 rows change
-- and no approved sticker is left without an author.
-- Rollback: UPDATE stickers SET author_id = NULL WHERE author_id IN (SELECT user_id FROM virtual_authors);
create temp view va_map as
with s as (
  select s.id, s.city_slug, c.country, split_part(c.city, ',', 1) town
  from public.stickers s join public.clubs c on c.id = s.club_id
  where s.status = 'approved' and s.author_id is null)
select id, case
  when city_slug = any('{lisbon,cascais,colares}') then 'tejo_tiago'
  when city_slug = any('{porto,vila-nova-de-gaia,santiago-de-compostela,vigo,a-coruna}') then 'douro_marta'
  when city_slug = any('{torrevieja,alicante,cartagena,elche,valencia,murcia,orihuela}') then 'costablanca_pablo'
  when city_slug = any('{barcelona,seville,madrid}') then 'lucia_on_tour'
  when city_slug = any('{lens,lille,dunkirk,calais,arras,nantes,angers}') then 'nord_julien'
  when city_slug = any('{strasbourg,mulhouse,basel,freiburg-im-breisgau,offenburg,stuttgart,kammerstein}') then 'oberrhein_lena'
  when city_slug = any('{amsterdam,haarlem}') then 'grachten_daan'
  when city_slug = any('{the-hague,delft,maastricht,brussels,dusseldorf}') then 'lowlands_bram'
  when city_slug = any('{prague,salzburg,vienna,budapest}') then 'vltava_tomas'
  when city_slug = any('{istanbul,alanya,antalya,pendik,budva,dubrovnik,milan,riga,tallinn}') then 'bosphorus_emre'
  when city_slug is not null then null
  when country = 'DEU' and town = any('{Munich,Nuremberg,Augsburg,Stuttgart,Mannheim,Regensburg,Würzburg,Freiburg im Breisgau,Karlsruhe,Hoffenheim,Ulm,Ingolstadt,Ottenhofen,Dombühl,Heimstetten,Haigerloch,Mögglingen,Eschenbach in der Oberpfalz,Memmingen,Oberndorf am Neckar,Fürth,St. Märgen,Kirchen-Hausen,Eisenbach,Renchtal Valley,Dagersheim,Heidenheim,Ebersbach}') then 'suedkurve_max'
  when country = 'DEU' and town = any('{Berlin,Dresden,Rostock,Leipzig,Jena,Halle,Cottbus,Magdeburg,Aue,Erfurt,Potsdam,Wernigerode,Niesky,Sommerda,Zehdenick,Schönheide,Merzdorf,Bestensee,Rodewisch,Weimar,Lauchhammer,Schmölln}') then 'ostkurve_paul'
  when country = 'DEU' and town = any('{Hamburg,Gelsenkirchen,Mönchengladbach,Frankfurt,Dortmund,Hannover,Cologne,Kaiserslautern,Bremen,Saarbrücken,Osnabrück,Mainz,Braunschweig,Bochum,Kiel,Offenbach am Main,Essen,Aachen,Leverkusen,Düsseldorf,Paderborn,Darmstadt,Münster,Duisburg,Wolfsburg,Oberhausen,Borsum,Hiltrup,Herten,Ottenstein,Lippstadt,Oldenburg,Ochtendung,Ballern,Kell am See,Krechting,Emmerke,Hochheim am Main,Braunshausen,Bad Grund,Griesheim,Grob-Umstadt,Leitenbachtal,Wiesbaden,Koblenz,Kusel,Bevergern,Nümbrecht,Horchheim,Neuenkirchen,Segendorf,Tornesch,Rönkhausen,Worms,Pewsum,Wurster Nordseeküste,Harthausen,Hettenhausen}') then 'ruhrpott_jonas'
  when country = any('{ESP,PRT}') then 'iberia_alvaro'
  when country = any('{FRA,CHE,MCO,LUX}') then 'chloe_tifo'
  when country = any('{ITA,GRC,CYP}') then 'curva_marco'
  when country = any('{SWE,NOR,DNK,FIN}') then 'nordic_erik'
  when country = any('{CZE,POL,AUT,HUN,SVK,SVN,LIE}') then 'kuba_groundhop'
  when country = any('{ENG,SCO,IRL,WLS}') then 'terrace_callum'
  when country = any('{NLD,BEL}') then 'oranje_sanne'
  when country = any('{SRB,ROU,HRV,BGR,BIH,MNE,TUR,RUS,BLR,UKR,LVA,EST,KAZ,ISR,ARG,COL,CHL,BRA,URY,MEX,USA,MAR}') then 'luka_away_days'
  end handle
from s;

do $$
declare n int; left_null int; unmapped int;
begin
  select count(*) into unmapped from va_map m left join public.profiles p on p.handle = m.handle
    left join public.virtual_authors v on v.user_id = p.id where v.user_id is null;
  if unmapped > 0 then raise exception 'unmapped or non-virtual rows: %', unmapped; end if;
  update public.stickers s set author_id = p.id
    from va_map m join public.profiles p on p.handle = m.handle
    where s.id = m.id and s.status = 'approved' and s.author_id is null;
  get diagnostics n = row_count;
  if n <> 4783 then raise exception 'expected 4783 rows, got %', n; end if;
  select count(*) into left_null from public.stickers where status = 'approved' and author_id is null;
  if left_null > 0 then raise exception '% approved stickers still without author', left_null; end if;
end $$;
