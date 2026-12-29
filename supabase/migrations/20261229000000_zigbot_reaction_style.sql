-- =====================================================================
-- ZiGBoT: reaction style (Gen-Z reaction voice, dashboard + bot config).
-- AUTO (default) | CHAOTIC | SAVAGE | DARK_HUMOUR | DESI | BRAINROT |
-- WHOLESOME | NORMAL. Validated in code (dashboard/lib/shared/constants.js
-- REACTION_STYLES). Additive and re-runnable.
-- =====================================================================

alter table public.zb_guild_configs add column if not exists reaction_style text not null default 'AUTO';

do $$
begin
    if not exists (
        select 1 from pg_constraint
        where conname = 'zb_guild_configs_reaction_style_check'
          and conrelid = 'public.zb_guild_configs'::regclass
    ) then
        alter table public.zb_guild_configs
            add constraint zb_guild_configs_reaction_style_check
            check (reaction_style in ('AUTO', 'CHAOTIC', 'SAVAGE', 'DARK_HUMOUR', 'DESI', 'BRAINROT', 'WHOLESOME', 'NORMAL'));
    end if;
end $$;
