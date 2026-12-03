-- =============================================================================
-- Jardín IoT · Modelo de datos v2 · 11 · «Mi planta» (catálogo botánico y planta asociada al dispositivo)
-- Migración ADITIVA: no modifica ni recrea ningún objeto de las migraciones 1–10.
--   · catalog_schema  tbl_grupo_planta, tbl_nivel_dificultad, tbl_fuente_datos_botanicos, tbl_licencia_imagen,
--                     tbl_estado_identificacion (catálogos; lectura para usuarios autenticados).
--   · core_schema     tbl_especie_planta (IDENTIDAD de cada especie; los textos curados viven versionados en el repositorio),
--                     tbl_imagen_especie (atribución: autor, título, licencia, página de Commons),
--                     tbl_especie_fuente (procedencia de los datos),
--                     tbl_planta_dispositivo (asociación HISTÓRICA, sólo inserción: asignar cierra la vigente y abre otra).
--   · semantic_schema view_planta_dispositivo_detalle · api_schema view_api_planta_dispositivo, view_api_especie_planta,
--                     view_api_grupo_planta, view_api_estado_identificacion (security_invoker).
--   · api_schema.fn_asignar_planta  única vía de escritura (operador o administrador del dispositivo) con auditoría `plant.assign`.
-- La especie elegida NO cambia ningún parámetro del hardware ni regla de seguridad del firmware: es un dato descriptivo.
-- La identificación puede ser TENTATIVA o NO_CONFIRMADA; no se inventan datos ni se convierten recomendaciones a % de sensor.
-- =============================================================================

-- ------------------------------------------------------------------ catálogos
create table catalog_schema.tbl_grupo_planta (
  id_grupo_planta   smallint not null constraint pk_grupo_planta primary key,
  cod_grupo_planta  text     not null constraint uq_grupo_planta_cod unique,
  desc_grupo_planta text     not null,
  es_activo   boolean  not null default true,
  constraint chk_grupo_planta_cod check (cod_grupo_planta <> '' and cod_grupo_planta = btrim(cod_grupo_planta))
);
insert into catalog_schema.tbl_grupo_planta (id_grupo_planta, cod_grupo_planta, desc_grupo_planta) values
  (1, 'suculenta_roseta', 'Suculenta en roseta'),
  (2, 'suculenta_hoja_gruesa', 'Suculenta de hoja gruesa'),
  (3, 'rastrera', 'Rastrera o colgante'),
  (4, 'interior', 'Planta de interior'),
  (5, 'otra', 'Otra');

create table catalog_schema.tbl_nivel_dificultad (
  id_nivel_dificultad   smallint not null constraint pk_nivel_dificultad primary key,
  cod_nivel_dificultad  text     not null constraint uq_nivel_dificultad_cod unique,
  desc_nivel_dificultad text     not null,
  es_activo   boolean  not null default true,
  constraint chk_nivel_dificultad_cod check (cod_nivel_dificultad <> '' and cod_nivel_dificultad = btrim(cod_nivel_dificultad))
);
insert into catalog_schema.tbl_nivel_dificultad (id_nivel_dificultad, cod_nivel_dificultad, desc_nivel_dificultad) values
  (1, 'facil', 'Fácil'),
  (2, 'media', 'Media'),
  (3, 'dificil', 'Difícil');

create table catalog_schema.tbl_fuente_datos_botanicos (
  id_fuente_datos_botanicos   smallint not null constraint pk_fuente_datos_botanicos primary key,
  cod_fuente_datos_botanicos  text     not null constraint uq_fuente_datos_botanicos_cod unique,
  desc_fuente_datos_botanicos text     not null,
  es_activo   boolean  not null default true,
  constraint chk_fuente_datos_botanicos_cod check (cod_fuente_datos_botanicos <> '' and cod_fuente_datos_botanicos = btrim(cod_fuente_datos_botanicos))
);
insert into catalog_schema.tbl_fuente_datos_botanicos (id_fuente_datos_botanicos, cod_fuente_datos_botanicos, desc_fuente_datos_botanicos) values
  (1, 'gbif', 'GBIF (taxonomía y sinónimos)'),
  (2, 'wikipedia_es', 'Wikipedia en español'),
  (3, 'wikipedia_en', 'Wikipedia en inglés'),
  (4, 'aspca', 'ASPCA (toxicidad)'),
  (5, 'wikimedia_commons', 'Wikimedia Commons (imágenes)'),
  (6, 'perenual', 'Perenual (cuidado, proveedor opcional)'),
  (7, 'curado_proyecto', 'Curaduría del proyecto'),
  (8, 'manual_usuario', 'Perfil manual escrito por una persona');

create table catalog_schema.tbl_licencia_imagen (
  id_licencia_imagen   smallint not null constraint pk_licencia_imagen primary key,
  cod_licencia_imagen  text     not null constraint uq_licencia_imagen_cod unique,
  desc_licencia_imagen text     not null,
  es_activo   boolean  not null default true,
  constraint chk_licencia_imagen_cod check (cod_licencia_imagen <> '' and cod_licencia_imagen = btrim(cod_licencia_imagen))
);
insert into catalog_schema.tbl_licencia_imagen (id_licencia_imagen, cod_licencia_imagen, desc_licencia_imagen) values
  (1, 'CC0', 'CC0 (dedicación al dominio público)'),
  (2, 'CC_BY', 'CC BY (atribución)'),
  (3, 'CC_BY_SA', 'CC BY-SA (atribución, compartir igual)'),
  (4, 'DOMINIO_PUBLICO', 'Dominio público');

create table catalog_schema.tbl_estado_identificacion (
  id_estado_identificacion   smallint not null constraint pk_estado_identificacion primary key,
  cod_estado_identificacion  text     not null constraint uq_estado_identificacion_cod unique,
  desc_estado_identificacion text     not null,
  es_activo   boolean  not null default true,
  constraint chk_estado_identificacion_cod check (cod_estado_identificacion <> '' and cod_estado_identificacion = btrim(cod_estado_identificacion))
);
insert into catalog_schema.tbl_estado_identificacion (id_estado_identificacion, cod_estado_identificacion, desc_estado_identificacion) values
  (1, 'CONFIRMADA', 'Confirmada'),
  (2, 'TENTATIVA', 'Tentativa (pendiente de confirmación)'),
  (3, 'NO_CONFIRMADA', 'No confirmada');

insert into catalog_schema.tbl_tipo_accion_auditoria (id_tipo_accion_auditoria, cod_tipo_accion_auditoria, desc_tipo_accion_auditoria) values
  (9, 'plant.assign', 'Asignación de una planta a un dispositivo');

-- ------------------------------------------------------------------ especies (identidad, imagen y procedencia)
create table core_schema.tbl_especie_planta (
  id_especie_planta     smallint not null constraint pk_especie_planta primary key,
  cod_especie_planta    text     not null constraint uq_especie_planta_cod unique,
  desc_nombre_cientifico text    not null,
  desc_familia          text,
  id_grupo_planta       smallint not null constraint fk_especie_planta_grupo references catalog_schema.tbl_grupo_planta (id_grupo_planta),
  id_nivel_dificultad   smallint not null constraint fk_especie_planta_dificultad references catalog_schema.tbl_nivel_dificultad (id_nivel_dificultad),
  num_gbif_id           integer,
  desc_estado_gbif      text,
  desc_version_catalogo text     not null,
  es_activo             boolean  not null default true,
  constraint chk_especie_planta_cod check (cod_especie_planta <> '' and cod_especie_planta = btrim(cod_especie_planta))
);

create table core_schema.tbl_imagen_especie (
  id_imagen_especie          bigint generated always as identity constraint pk_imagen_especie primary key,
  id_especie_planta          smallint not null constraint fk_imagen_especie_especie references core_schema.tbl_especie_planta (id_especie_planta),
  desc_archivo               text not null constraint chk_imagen_especie_archivo check (btrim(desc_archivo) <> ''),
  desc_miniatura             text,
  num_ancho                  smallint,
  num_alto                   smallint,
  desc_titulo                text not null,
  desc_autor                 text not null,
  id_licencia_imagen         smallint not null constraint fk_imagen_especie_licencia references catalog_schema.tbl_licencia_imagen (id_licencia_imagen),
  desc_licencia_nombre       text not null,
  desc_licencia_url          text,
  desc_pagina_atribucion_url text not null,
  desc_fuente                text not null,
  fecha_consulta             date not null,
  constraint uq_imagen_especie_especie unique (id_especie_planta)
);

create table core_schema.tbl_especie_fuente (
  id_especie_planta         smallint not null constraint fk_especie_fuente_especie references core_schema.tbl_especie_planta (id_especie_planta),
  id_fuente_datos_botanicos smallint not null constraint fk_especie_fuente_fuente references catalog_schema.tbl_fuente_datos_botanicos (id_fuente_datos_botanicos),
  desc_url                  text,
  desc_licencia_texto       text not null,
  fecha_consulta            date not null,
  constraint pk_especie_fuente primary key (id_especie_planta, id_fuente_datos_botanicos)
);

insert into core_schema.tbl_especie_planta (id_especie_planta, cod_especie_planta, desc_nombre_cientifico, desc_familia, id_grupo_planta, id_nivel_dificultad, num_gbif_id, desc_estado_gbif, desc_version_catalogo) values
  (1, 'callisia_navicularis', 'Callisia navicularis', 'Commelinaceae', 3, 1, 5303419, 'accepted', '2026-12-03.1'),
  (2, 'callisia_repens', 'Callisia repens', 'Commelinaceae', 3, 1, 5303420, 'accepted', '2026-12-03.1'),
  (3, 'echeveria_elegans', 'Echeveria elegans', 'Crassulaceae', 1, 1, 8315197, 'accepted', '2026-12-03.1'),
  (4, 'haworthiopsis_attenuata', 'Haworthiopsis attenuata', 'Asphodelaceae', 1, 1, 9388529, 'accepted', '2026-12-03.1'),
  (5, 'crassula_ovata', 'Crassula ovata', 'Crassulaceae', 2, 1, 5362063, 'accepted', '2026-12-03.1'),
  (6, 'crassula_pellucida', 'Crassula pellucida', 'Crassulaceae', 3, 1, 8028273, 'accepted', '2026-12-03.1'),
  (7, 'peperomia_obtusifolia', 'Peperomia obtusifolia', 'Piperaceae', 4, 1, 3086423, 'accepted', '2026-12-03.1'),
  (8, 'pilea_peperomioides', 'Pilea peperomioides', 'Urticaceae', 4, 1, 5669632, 'accepted', '2026-12-03.1'),
  (9, 'fittonia_albivenis', 'Fittonia albivenis', 'Acanthaceae', 3, 2, 5574508, 'accepted', '2026-12-03.1'),
  (10, 'sedum_rubrotinctum', 'Sedum × rubrotinctum', 'Crassulaceae', 2, 1, 5688562, 'accepted', '2026-12-03.1'),
  (11, 'tradescantia_pallida', 'Tradescantia pallida', 'Commelinaceae', 3, 1, 2765221, 'accepted', '2026-12-03.1'),
  (12, 'tradescantia_zebrina', 'Tradescantia zebrina', 'Commelinaceae', 3, 1, 2765359, 'accepted', '2026-12-03.1');

insert into core_schema.tbl_imagen_especie (id_especie_planta, desc_archivo, desc_miniatura, num_ancho, num_alto, desc_titulo, desc_autor, id_licencia_imagen, desc_licencia_nombre, desc_licencia_url, desc_pagina_atribucion_url, desc_fuente, fecha_consulta) values
  (1, 'plantas/callisia_navicularis.webp', 'plantas/callisia_navicularis-m.webp', 800, 600, 'File:Tradescantia navicularis 2017-09-26 4447.jpg', 'Salicyna', 3, 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0', 'https://commons.wikimedia.org/wiki/File:Tradescantia_navicularis_2017-09-26_4447.jpg', 'Wikimedia Commons', '2026-12-03'),
  (2, 'plantas/callisia_repens.webp', 'plantas/callisia_repens-m.webp', 800, 600, 'File:Callisia repens starr.jpg', 'Forest and Kim Starr', 2, 'CC BY 2.0', 'https://creativecommons.org/licenses/by/2.0', 'https://commons.wikimedia.org/wiki/File:Callisia_repens_starr.jpg', 'Wikimedia Commons', '2026-12-03'),
  (3, 'plantas/echeveria_elegans.webp', 'plantas/echeveria_elegans-m.webp', 800, 600, 'File:Echeveria elegans Edinburg botanical garden 03.jpg', 'Syrio', 3, 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0', 'https://commons.wikimedia.org/wiki/File:Echeveria_elegans_Edinburg_botanical_garden_03.jpg', 'Wikimedia Commons', '2026-12-03'),
  (4, 'plantas/haworthiopsis_attenuata.webp', 'plantas/haworthiopsis_attenuata-m.webp', 600, 800, 'File:Haworthiopsis attenuata in pot.jpg', 'Dandy1022', 3, 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0', 'https://commons.wikimedia.org/wiki/File:Haworthiopsis_attenuata_in_pot.jpg', 'Wikimedia Commons', '2026-12-03'),
  (5, 'plantas/crassula_ovata.webp', 'plantas/crassula_ovata-m.webp', 800, 532, 'File:Crassula ovata - Göttingen.jpg', 'Illustratedjc', 3, 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0', 'https://commons.wikimedia.org/wiki/File:Crassula_ovata_-_G%C3%B6ttingen.jpg', 'Wikimedia Commons', '2026-12-03'),
  (6, 'plantas/crassula_pellucida.webp', 'plantas/crassula_pellucida-m.webp', 800, 600, 'File:Crassula pellucida marginalis Variegata (6191711725).jpg', 'stephen boisvert from Chicago, United States', 2, 'CC BY 2.0', 'https://creativecommons.org/licenses/by/2.0', 'https://commons.wikimedia.org/wiki/File:Crassula_pellucida_marginalis_Variegata_(6191711725).jpg', 'Wikimedia Commons', '2026-12-03'),
  (7, 'plantas/peperomia_obtusifolia.webp', 'plantas/peperomia_obtusifolia-m.webp', 800, 457, 'File:Peperomia obtusifolia, Conservatorio botánico, Fort Wayne, Indiana, Estados Unidos, 2012-11-12, DD 01.jpg', 'Diego Delso', 3, 'CC BY-SA 3.0', 'https://creativecommons.org/licenses/by-sa/3.0', 'https://commons.wikimedia.org/wiki/File:Peperomia_obtusifolia,_Conservatorio_bot%C3%A1nico,_Fort_Wayne,_Indiana,_Estados_Unidos,_2012-11-12,_DD_01.jpg', 'Wikimedia Commons', '2026-12-03'),
  (8, 'plantas/pilea_peperomioides.webp', 'plantas/pilea_peperomioides-m.webp', 800, 533, 'File:Pilea peperomioides - Ботаничка градина Скопје (2).jpg', 'Dandarmkd', 3, 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0', 'https://commons.wikimedia.org/wiki/File:Pilea_peperomioides_-_%D0%91%D0%BE%D1%82%D0%B0%D0%BD%D0%B8%D1%87%D0%BA%D0%B0_%D0%B3%D1%80%D0%B0%D0%B4%D0%B8%D0%BD%D0%B0_%D0%A1%D0%BA%D0%BE%D0%BF%D1%98%D0%B5_(2).jpg', 'Wikimedia Commons', '2026-12-03'),
  (9, 'plantas/fittonia_albivenis.webp', 'plantas/fittonia_albivenis-m.webp', 800, 600, 'File:Fittonia albivenis Fitonia białożyłkowa 2024-02-29 Graz 01.jpg', 'Agnieszka Kwiecień, Nova', 3, 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0', 'https://commons.wikimedia.org/wiki/File:Fittonia_albivenis_Fitonia_bia%C5%82o%C5%BCy%C5%82kowa_2024-02-29_Graz_01.jpg', 'Wikimedia Commons', '2026-12-03'),
  (10, 'plantas/sedum_rubrotinctum.webp', 'plantas/sedum_rubrotinctum-m.webp', 800, 534, 'File:Sedum rubrotinctum kz1.jpg', 'Krzysztof Ziarnek, Kenraiz', 3, 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0', 'https://commons.wikimedia.org/wiki/File:Sedum_rubrotinctum_kz1.jpg', 'Wikimedia Commons', '2026-12-03'),
  (11, 'plantas/tradescantia_pallida.webp', 'plantas/tradescantia_pallida-m.webp', 800, 533, 'File:Tradescantia pallida - Ботаничка градина Скопје (1).jpg', 'Dandarmkd', 3, 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0', 'https://commons.wikimedia.org/wiki/File:Tradescantia_pallida_-_%D0%91%D0%BE%D1%82%D0%B0%D0%BD%D0%B8%D1%87%D0%BA%D0%B0_%D0%B3%D1%80%D0%B0%D0%B4%D0%B8%D0%BD%D0%B0_%D0%A1%D0%BA%D0%BE%D0%BF%D1%98%D0%B5_(1).jpg', 'Wikimedia Commons', '2026-12-03'),
  (12, 'plantas/tradescantia_zebrina.webp', 'plantas/tradescantia_zebrina-m.webp', 800, 640, 'File:20260317 Tradescantia zebrina 01.jpg', 'Flocci Nivis', 2, 'CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0', 'https://commons.wikimedia.org/wiki/File:20260317_Tradescantia_zebrina_01.jpg', 'Wikimedia Commons', '2026-12-03');

insert into core_schema.tbl_especie_fuente (id_especie_planta, id_fuente_datos_botanicos, desc_url, desc_licencia_texto, fecha_consulta) values
  (1, 1, 'https://www.gbif.org/species/5303419', 'CC BY 4.0 (datos taxonómicos de GBIF)', '2026-12-03'),
  (1, 3, 'https://en.wikipedia.org/wiki/Callisia_navicularis', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (1, 5, 'https://commons.wikimedia.org/wiki/File:Tradescantia_navicularis_2017-09-26_4447.jpg', 'CC BY-SA 4.0', '2026-12-03'),
  (1, 7, null, 'Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.', '2026-12-03'),
  (2, 1, 'https://www.gbif.org/species/5303420', 'CC BY 4.0 (datos taxonómicos de GBIF)', '2026-12-03'),
  (2, 3, 'https://en.wikipedia.org/wiki/Callisia_repens', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (2, 5, 'https://commons.wikimedia.org/wiki/File:Callisia_repens_starr.jpg', 'CC BY 2.0', '2026-12-03'),
  (2, 7, null, 'Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.', '2026-12-03'),
  (3, 1, 'https://www.gbif.org/species/8315197', 'CC BY 4.0 (datos taxonómicos de GBIF)', '2026-12-03'),
  (3, 2, 'https://es.wikipedia.org/wiki/Echeveria_elegans', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (3, 3, 'https://en.wikipedia.org/wiki/Echeveria_elegans', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (3, 5, 'https://commons.wikimedia.org/wiki/File:Echeveria_elegans_Edinburg_botanical_garden_03.jpg', 'CC BY-SA 4.0', '2026-12-03'),
  (3, 7, null, 'Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.', '2026-12-03'),
  (4, 1, 'https://www.gbif.org/species/9388529', 'CC BY 4.0 (datos taxonómicos de GBIF)', '2026-12-03'),
  (4, 2, 'https://es.wikipedia.org/wiki/Haworthiopsis_attenuata', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (4, 3, 'https://en.wikipedia.org/wiki/Haworthiopsis_attenuata', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (4, 4, 'https://www.aspca.org/pet-care/animal-poison-control/toxic-and-non-toxic-plants/zebra-haworthia', '© ASPCA (sólo se cita el dato de toxicidad, con enlace a la fuente)', '2026-12-03'),
  (4, 5, 'https://commons.wikimedia.org/wiki/File:Haworthiopsis_attenuata_in_pot.jpg', 'CC BY-SA 4.0', '2026-12-03'),
  (4, 7, null, 'Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.', '2026-12-03'),
  (5, 1, 'https://www.gbif.org/species/5362063', 'CC BY 4.0 (datos taxonómicos de GBIF)', '2026-12-03'),
  (5, 2, 'https://es.wikipedia.org/wiki/Crassula_ovata', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (5, 3, 'https://en.wikipedia.org/wiki/Crassula_ovata', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (5, 4, 'https://www.aspca.org/pet-care/animal-poison-control/toxic-and-non-toxic-plants/jade-plant', '© ASPCA (sólo se cita el dato de toxicidad, con enlace a la fuente)', '2026-12-03'),
  (5, 5, 'https://commons.wikimedia.org/wiki/File:Crassula_ovata_-_G%C3%B6ttingen.jpg', 'CC BY-SA 4.0', '2026-12-03'),
  (5, 7, null, 'Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.', '2026-12-03'),
  (6, 1, 'https://www.gbif.org/species/8028273', 'CC BY 4.0 (datos taxonómicos de GBIF)', '2026-12-03'),
  (6, 3, 'https://en.wikipedia.org/wiki/Crassula_pellucida', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (6, 5, 'https://commons.wikimedia.org/wiki/File:Crassula_pellucida_marginalis_Variegata_(6191711725).jpg', 'CC BY 2.0', '2026-12-03'),
  (6, 7, null, 'Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.', '2026-12-03'),
  (7, 1, 'https://www.gbif.org/species/3086423', 'CC BY 4.0 (datos taxonómicos de GBIF)', '2026-12-03'),
  (7, 2, 'https://es.wikipedia.org/wiki/Peperomia_obtusifolia', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (7, 3, 'https://en.wikipedia.org/wiki/Peperomia_obtusifolia', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (7, 4, 'https://www.aspca.org/pet-care/animal-poison-control/toxic-and-non-toxic-plants/baby-rubber-plant', '© ASPCA (sólo se cita el dato de toxicidad, con enlace a la fuente)', '2026-12-03'),
  (7, 5, 'https://commons.wikimedia.org/wiki/File:Peperomia_obtusifolia,_Conservatorio_bot%C3%A1nico,_Fort_Wayne,_Indiana,_Estados_Unidos,_2012-11-12,_DD_01.jpg', 'CC BY-SA 3.0', '2026-12-03'),
  (7, 7, null, 'Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.', '2026-12-03'),
  (8, 1, 'https://www.gbif.org/species/5669632', 'CC BY 4.0 (datos taxonómicos de GBIF)', '2026-12-03'),
  (8, 2, 'https://es.wikipedia.org/wiki/Pilea_peperomioides', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (8, 3, 'https://en.wikipedia.org/wiki/Pilea_peperomioides', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (8, 5, 'https://commons.wikimedia.org/wiki/File:Pilea_peperomioides_-_%D0%91%D0%BE%D1%82%D0%B0%D0%BD%D0%B8%D1%87%D0%BA%D0%B0_%D0%B3%D1%80%D0%B0%D0%B4%D0%B8%D0%BD%D0%B0_%D0%A1%D0%BA%D0%BE%D0%BF%D1%98%D0%B5_(2).jpg', 'CC BY-SA 4.0', '2026-12-03'),
  (8, 7, null, 'Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.', '2026-12-03'),
  (9, 1, 'https://www.gbif.org/species/5574508', 'CC BY 4.0 (datos taxonómicos de GBIF)', '2026-12-03'),
  (9, 3, 'https://en.wikipedia.org/wiki/Fittonia_albivenis', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (9, 4, 'https://www.aspca.org/pet-care/animal-poison-control/toxic-and-non-toxic-plants/nerve-plant', '© ASPCA (sólo se cita el dato de toxicidad, con enlace a la fuente)', '2026-12-03'),
  (9, 5, 'https://commons.wikimedia.org/wiki/File:Fittonia_albivenis_Fitonia_bia%C5%82o%C5%BCy%C5%82kowa_2024-02-29_Graz_01.jpg', 'CC BY-SA 4.0', '2026-12-03'),
  (9, 7, null, 'Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.', '2026-12-03'),
  (10, 1, 'https://www.gbif.org/species/5688562', 'CC BY 4.0 (datos taxonómicos de GBIF)', '2026-12-03'),
  (10, 3, 'https://en.wikipedia.org/wiki/Sedum_rubrotinctum', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (10, 5, 'https://commons.wikimedia.org/wiki/File:Sedum_rubrotinctum_kz1.jpg', 'CC BY-SA 4.0', '2026-12-03'),
  (10, 7, null, 'Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.', '2026-12-03'),
  (11, 1, 'https://www.gbif.org/species/2765221', 'CC BY 4.0 (datos taxonómicos de GBIF)', '2026-12-03'),
  (11, 2, 'https://es.wikipedia.org/wiki/Tradescantia_pallida', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (11, 3, 'https://en.wikipedia.org/wiki/Tradescantia_pallida', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (11, 4, 'https://www.aspca.org/pet-care/animal-poison-control/toxic-and-non-toxic-plants/inch-plant', '© ASPCA (sólo se cita el dato de toxicidad, con enlace a la fuente)', '2026-12-03'),
  (11, 5, 'https://commons.wikimedia.org/wiki/File:Tradescantia_pallida_-_%D0%91%D0%BE%D1%82%D0%B0%D0%BD%D0%B8%D1%87%D0%BA%D0%B0_%D0%B3%D1%80%D0%B0%D0%B4%D0%B8%D0%BD%D0%B0_%D0%A1%D0%BA%D0%BE%D0%BF%D1%98%D0%B5_(1).jpg', 'CC BY-SA 4.0', '2026-12-03'),
  (11, 7, null, 'Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.', '2026-12-03'),
  (12, 1, 'https://www.gbif.org/species/2765359', 'CC BY 4.0 (datos taxonómicos de GBIF)', '2026-12-03'),
  (12, 3, 'https://en.wikipedia.org/wiki/Tradescantia_zebrina', 'CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)', '2026-12-03'),
  (12, 4, 'https://www.aspca.org/pet-care/animal-poison-control/toxic-and-non-toxic-plants/inch-plant', '© ASPCA (sólo se cita el dato de toxicidad, con enlace a la fuente)', '2026-12-03'),
  (12, 5, 'https://commons.wikimedia.org/wiki/File:20260317_Tradescantia_zebrina_01.jpg', 'CC BY 4.0', '2026-12-03'),
  (12, 7, null, 'Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.', '2026-12-03');

-- ------------------------------------------------------------------ planta asociada al dispositivo (append-only, versionada)
create table core_schema.tbl_planta_dispositivo (
  id_planta_dispositivo     bigint generated always as identity constraint pk_planta_dispositivo primary key,
  id_dispositivo            bigint not null
                            constraint fk_planta_dispositivo_dispositivo references core_schema.tbl_dispositivo (id_dispositivo) on delete cascade,
  num_version               integer not null constraint chk_planta_dispositivo_version check (num_version >= 1),
  id_especie_planta         smallint constraint fk_planta_dispositivo_especie references core_schema.tbl_especie_planta (id_especie_planta),
  id_estado_identificacion  smallint not null
                            constraint fk_planta_dispositivo_estado references catalog_schema.tbl_estado_identificacion (id_estado_identificacion),
  id_fuente_datos_botanicos smallint not null
                            constraint fk_planta_dispositivo_fuente references catalog_schema.tbl_fuente_datos_botanicos (id_fuente_datos_botanicos),
  desc_nombre_personalizado text
                            constraint chk_planta_dispositivo_nombre check (
                              desc_nombre_personalizado is null
                              or (btrim(desc_nombre_personalizado) <> '' and char_length(desc_nombre_personalizado) <= 80)),
  desc_notas                text constraint chk_planta_dispositivo_notas check (desc_notas is null or char_length(desc_notas) <= 500),
  desc_version_catalogo     text,
  fecha_vigencia_desde      timestamptz not null default now(),
  fecha_vigencia_hasta      timestamptz,
  id_asignador              uuid constraint fk_planta_dispositivo_asignador references core_schema.tbl_perfil (id_perfil) on delete set null,
  desc_asignador            text not null,
  constraint uq_planta_dispositivo_version unique (id_dispositivo, num_version),
  -- una planta sin especie del catálogo (perfil manual) exige un nombre escrito por la persona
  constraint chk_planta_dispositivo_identidad check (
    id_especie_planta is not null or (desc_nombre_personalizado is not null and btrim(desc_nombre_personalizado) <> '')),
  constraint chk_planta_dispositivo_vigencia check (fecha_vigencia_hasta is null or fecha_vigencia_hasta >= fecha_vigencia_desde)
);
-- a lo sumo UNA planta vigente por dispositivo
create unique index idx_planta_dispositivo_vigente on core_schema.tbl_planta_dispositivo (id_dispositivo) where fecha_vigencia_hasta is null;
create index idx_planta_dispositivo_desde on core_schema.tbl_planta_dispositivo (id_dispositivo, fecha_vigencia_desde desc);

-- Sólo se permite cerrar la vigencia (de NULL a una fecha) sin tocar ningún otro dato.
create function core_schema.fn_proteger_planta_dispositivo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and old.fecha_vigencia_hasta is null and new.fecha_vigencia_hasta is not null
     and (to_jsonb(new) - array['fecha_vigencia_hasta']) = (to_jsonb(old) - array['fecha_vigencia_hasta']) then
    return new;
  end if;
  -- ON DELETE SET NULL del perfil que asignó: sólo cambia la referencia al usuario
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - array['id_asignador']) = (to_jsonb(old) - array['id_asignador']) then
    return new;
  end if;
  raise exception 'PLANTA_SOLO_CIERRE_DE_VIGENCIA' using errcode = 'P0422';
end;
$$;
create trigger trg_planta_dispositivo_inmutable
  before update on core_schema.tbl_planta_dispositivo
  for each row execute function core_schema.fn_proteger_planta_dispositivo();

-- ------------------------------------------------------------------ vistas
create view semantic_schema.view_planta_dispositivo_detalle with (security_invoker = true) as
select p.id_planta_dispositivo, d.cod_dispositivo, d.es_simulado, p.num_version,
       e.cod_especie_planta, e.desc_nombre_cientifico, g.cod_grupo_planta,
       st.cod_estado_identificacion, f.cod_fuente_datos_botanicos,
       p.desc_nombre_personalizado, p.desc_notas, p.desc_version_catalogo,
       p.fecha_vigencia_desde, p.fecha_vigencia_hasta, (p.fecha_vigencia_hasta is null) as es_vigente,
       p.desc_asignador
  from core_schema.tbl_planta_dispositivo p
  join core_schema.tbl_dispositivo d on d.id_dispositivo = p.id_dispositivo
  join catalog_schema.tbl_estado_identificacion st on st.id_estado_identificacion = p.id_estado_identificacion
  join catalog_schema.tbl_fuente_datos_botanicos f on f.id_fuente_datos_botanicos = p.id_fuente_datos_botanicos
  left join core_schema.tbl_especie_planta e on e.id_especie_planta = p.id_especie_planta
  left join catalog_schema.tbl_grupo_planta g on g.id_grupo_planta = e.id_grupo_planta;

create view api_schema.view_api_planta_dispositivo with (security_invoker = true) as
select * from semantic_schema.view_planta_dispositivo_detalle;

create view api_schema.view_api_especie_planta with (security_invoker = true) as
select e.cod_especie_planta, e.desc_nombre_cientifico, e.desc_familia, g.cod_grupo_planta, n.cod_nivel_dificultad,
       e.num_gbif_id, e.desc_estado_gbif, e.desc_version_catalogo,
       i.desc_archivo, i.desc_titulo, i.desc_autor, l.cod_licencia_imagen, i.desc_licencia_nombre,
       i.desc_licencia_url, i.desc_pagina_atribucion_url, i.fecha_consulta as fecha_consulta_imagen
  from core_schema.tbl_especie_planta e
  join catalog_schema.tbl_grupo_planta g on g.id_grupo_planta = e.id_grupo_planta
  join catalog_schema.tbl_nivel_dificultad n on n.id_nivel_dificultad = e.id_nivel_dificultad
  left join core_schema.tbl_imagen_especie i on i.id_especie_planta = e.id_especie_planta
  left join catalog_schema.tbl_licencia_imagen l on l.id_licencia_imagen = i.id_licencia_imagen
 where e.es_activo;

create view api_schema.view_api_grupo_planta with (security_invoker = true) as
select cod_grupo_planta, desc_grupo_planta from catalog_schema.tbl_grupo_planta where es_activo;

create view api_schema.view_api_estado_identificacion with (security_invoker = true) as
select cod_estado_identificacion, desc_estado_identificacion from catalog_schema.tbl_estado_identificacion where es_activo;

-- ------------------------------------------------------------------ RLS
alter table catalog_schema.tbl_grupo_planta enable row level security;
alter table catalog_schema.tbl_grupo_planta force  row level security;
create policy pol_grupo_planta_select on catalog_schema.tbl_grupo_planta for select to authenticated using (true);
alter table catalog_schema.tbl_nivel_dificultad enable row level security;
alter table catalog_schema.tbl_nivel_dificultad force  row level security;
create policy pol_nivel_dificultad_select on catalog_schema.tbl_nivel_dificultad for select to authenticated using (true);
alter table catalog_schema.tbl_fuente_datos_botanicos enable row level security;
alter table catalog_schema.tbl_fuente_datos_botanicos force  row level security;
create policy pol_fuente_datos_botanicos_select on catalog_schema.tbl_fuente_datos_botanicos for select to authenticated using (true);
alter table catalog_schema.tbl_licencia_imagen enable row level security;
alter table catalog_schema.tbl_licencia_imagen force  row level security;
create policy pol_licencia_imagen_select on catalog_schema.tbl_licencia_imagen for select to authenticated using (true);
alter table catalog_schema.tbl_estado_identificacion enable row level security;
alter table catalog_schema.tbl_estado_identificacion force  row level security;
create policy pol_estado_identificacion_select on catalog_schema.tbl_estado_identificacion for select to authenticated using (true);

alter table core_schema.tbl_especie_planta enable row level security;
alter table core_schema.tbl_especie_planta force  row level security;
create policy pol_especie_planta_select on core_schema.tbl_especie_planta for select to authenticated using (true);
alter table core_schema.tbl_imagen_especie enable row level security;
alter table core_schema.tbl_imagen_especie force  row level security;
create policy pol_imagen_especie_select on core_schema.tbl_imagen_especie for select to authenticated using (true);
alter table core_schema.tbl_especie_fuente enable row level security;
alter table core_schema.tbl_especie_fuente force  row level security;
create policy pol_especie_fuente_select on core_schema.tbl_especie_fuente for select to authenticated using (true);

alter table core_schema.tbl_planta_dispositivo enable row level security;
alter table core_schema.tbl_planta_dispositivo force  row level security;
create policy pol_planta_dispositivo_select on core_schema.tbl_planta_dispositivo for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
-- (sin políticas de escritura: se escribe únicamente a través de la RPC de más abajo)

-- ------------------------------------------------------------------ RPC: asignar planta
create function api_schema.fn_asignar_planta(
  p_cod_dispositivo           text,
  p_cod_estado_identificacion text,
  p_cod_especie_planta        text default null,
  p_desc_nombre_personalizado text default null,
  p_desc_notas                text default null,
  p_desc_version_catalogo     text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_dev     core_schema.tbl_dispositivo;
  v_nivel   integer;
  v_estado  catalog_schema.tbl_estado_identificacion;
  v_esp     core_schema.tbl_especie_planta;
  v_nombre  text := nullif(btrim(coalesce(p_desc_nombre_personalizado, '')), '');
  v_notas   text := nullif(btrim(coalesce(p_desc_notas, '')), '');
  v_fuente  smallint;
  v_version integer;
  v_ahora   timestamptz := now();
  v_actor   text;
  v_id      bigint;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  -- el bloqueo de la fila del dispositivo serializa las asignaciones concurrentes (versiones sin huecos)
  select * into v_dev from core_schema.tbl_dispositivo where cod_dispositivo = p_cod_dispositivo for update;
  if not found then
    raise exception 'DEVICE_NOT_FOUND' using errcode = 'P0404';
  end if;
  v_nivel := core_schema.fn_nivel_rol_efectivo(v_dev.id_dispositivo);
  if v_nivel < 2 then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_estado from catalog_schema.tbl_estado_identificacion
   where cod_estado_identificacion = p_cod_estado_identificacion and es_activo;
  if not found then
    raise exception 'VALIDATION_ERROR:estado de identificación desconocido' using errcode = 'P0422';
  end if;
  if p_cod_especie_planta is not null then
    select * into v_esp from core_schema.tbl_especie_planta where cod_especie_planta = p_cod_especie_planta and es_activo;
    if not found then
      raise exception 'VALIDATION_ERROR:especie desconocida' using errcode = 'P0422';
    end if;
  elsif v_nombre is null then
    raise exception 'VALIDATION_ERROR:un perfil manual requiere un nombre' using errcode = 'P0422';
  end if;
  if v_nombre is not null and char_length(v_nombre) > 80 then
    raise exception 'VALIDATION_ERROR:el nombre debe tener entre 1 y 80 caracteres' using errcode = 'P0422';
  end if;
  if v_notas is not null and char_length(v_notas) > 500 then
    raise exception 'VALIDATION_ERROR:las notas admiten hasta 500 caracteres' using errcode = 'P0422';
  end if;
  -- límite de frecuencia: 30 asignaciones por hora y usuario
  if (select count(*) from core_schema.tbl_planta_dispositivo
       where id_asignador = v_uid and fecha_vigencia_desde > v_ahora - interval '1 hour') >= 30 then
    raise exception 'RATE_LIMIT' using errcode = 'P0429';
  end if;

  v_fuente := (select f.id_fuente_datos_botanicos from catalog_schema.tbl_fuente_datos_botanicos f
                where f.cod_fuente_datos_botanicos = case when p_cod_especie_planta is null then 'manual_usuario' else 'curado_proyecto' end);
  v_actor := core_schema.fn_actor_label(v_uid);

  -- cierra la vigente y abre la nueva (misma marca de tiempo: sin huecos ni solapes)
  update core_schema.tbl_planta_dispositivo
     set fecha_vigencia_hasta = v_ahora
   where id_dispositivo = v_dev.id_dispositivo and fecha_vigencia_hasta is null;
  v_version := coalesce((select max(num_version) from core_schema.tbl_planta_dispositivo where id_dispositivo = v_dev.id_dispositivo), 0) + 1;
  insert into core_schema.tbl_planta_dispositivo (
    id_dispositivo, num_version, id_especie_planta, id_estado_identificacion, id_fuente_datos_botanicos,
    desc_nombre_personalizado, desc_notas, desc_version_catalogo, fecha_vigencia_desde, id_asignador, desc_asignador)
  values (v_dev.id_dispositivo, v_version, v_esp.id_especie_planta, v_estado.id_estado_identificacion, v_fuente,
          v_nombre, v_notas, left(p_desc_version_catalogo, 20), v_ahora, v_uid, v_actor)
  returning id_planta_dispositivo into v_id;

  insert into core_schema.tbl_auditoria (
    desc_actor, id_usuario, id_rol, id_tipo_accion_auditoria, id_dispositivo, cod_objetivo, detalle)
  values (
    v_actor, v_uid, (select r.id_rol from catalog_schema.tbl_rol r where r.num_nivel = v_nivel),
    9, v_dev.id_dispositivo, 'plant:' || v_id::text,
    jsonb_build_object('especie', v_esp.cod_especie_planta, 'estado', v_estado.cod_estado_identificacion, 'version', v_version));

  return (select to_jsonb(x) from semantic_schema.view_planta_dispositivo_detalle x where x.id_planta_dispositivo = v_id);
end;
$$;

-- ------------------------------------------------------------------ privilegios (mínimo privilegio, explícitos)
revoke all on catalog_schema.tbl_grupo_planta, catalog_schema.tbl_nivel_dificultad, catalog_schema.tbl_fuente_datos_botanicos,
  catalog_schema.tbl_licencia_imagen, catalog_schema.tbl_estado_identificacion,
  core_schema.tbl_especie_planta, core_schema.tbl_imagen_especie, core_schema.tbl_especie_fuente, core_schema.tbl_planta_dispositivo
  from public, anon, authenticated, service_role;
revoke all on semantic_schema.view_planta_dispositivo_detalle, api_schema.view_api_planta_dispositivo, api_schema.view_api_especie_planta,
  api_schema.view_api_grupo_planta, api_schema.view_api_estado_identificacion
  from public, anon, authenticated, service_role;
revoke all on function core_schema.fn_proteger_planta_dispositivo() from public, anon, authenticated, service_role;
revoke all on function api_schema.fn_asignar_planta(text, text, text, text, text, text) from public, anon, authenticated, service_role;

grant select on catalog_schema.tbl_grupo_planta, catalog_schema.tbl_nivel_dificultad, catalog_schema.tbl_fuente_datos_botanicos,
  catalog_schema.tbl_licencia_imagen, catalog_schema.tbl_estado_identificacion,
  core_schema.tbl_especie_planta, core_schema.tbl_imagen_especie, core_schema.tbl_especie_fuente, core_schema.tbl_planta_dispositivo
  to authenticated;
grant select on semantic_schema.view_planta_dispositivo_detalle, api_schema.view_api_planta_dispositivo, api_schema.view_api_especie_planta,
  api_schema.view_api_grupo_planta, api_schema.view_api_estado_identificacion to authenticated;
grant execute on function api_schema.fn_asignar_planta(text, text, text, text, text, text) to authenticated;
