from flask import Flask, Response, request, session, redirect, url_for, render_template_string, abort, send_file
from werkzeug.middleware.proxy_fix import ProxyFix
from functools import wraps
from datetime import datetime, timezone, timedelta
from .db import (
    connect, RESOURCES, UNITS, BUILDINGS, EQUIPMENT_RECIPES, EQUIPMENT_LABELS,
    EQUIPMENT_UNITS, EQUIPMENT_EMOJI, resource_label, unit_label, building_label,
    resource_unit, unit_count_unit, resource_sort_key, resource_importance, unit_sort_key, equipment_sort_key, seed_player,
)
from .config import load
from .backup import BackupError, create_backup, decode_backup, restore_backup, backup_directory, save_backup, list_backups
import base64
import hashlib
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import hmac
import html
import json
import os
import secrets
from pathlib import Path
from urllib.request import Request as URLRequest, urlopen


SHELL = """<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>فرماندهی کل | پنل مدیریت</title>
<style>
@font-face{font-family:"Parastoo Print WOL";src:url("/assets/shafigh-mazar.ttf?v=2") format("truetype");font-style:normal;font-weight:400;font-display:swap}
*{box-sizing:border-box;font-family:"Parastoo Print WOL",Tahoma,Arial,sans-serif}html,body,button,input,select,textarea,option,table,th,td{font-family:"Parastoo Print WOL",Tahoma,Arial,sans-serif!important}body{margin:0;background:#f3f6fb;color:#17233b;font-family:"Parastoo Print WOL",Tahoma,Arial;overflow-x:hidden}.layout{display:flex;min-height:100vh}.side{width:250px;flex-shrink:0;background:linear-gradient(165deg,#0d1932,#172b50 68%,#1d3d70);color:#fff;padding:26px 18px;position:sticky;top:0;height:100vh;overflow:auto;box-shadow:8px 0 30px #10234816}.side h2{font-size:19px}.side a{display:flex;align-items:center;gap:8px;color:#dbe7ff;text-decoration:none;padding:12px;border-radius:11px;margin:6px 0;transition:background .22s,transform .22s,color .22s}.side a:hover,.side a.active{background:#ffffff1a;color:#fff;transform:translateX(-3px)}.side .logout{background:#8c2c3b;color:#fff;text-align:center;margin-top:22px;justify-content:center}.main{padding:28px;flex:1;min-width:0;animation:pageIn .42s ease both}.top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:16px 20px;background:linear-gradient(110deg,#fff,#edf4ff);border:1px solid #e0e9f7;border-radius:18px;box-shadow:0 8px 28px #152b5010}.top h1{margin:0 0 7px;font-size:23px}.muted{color:#71809a}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:15px;margin:22px 0}.card{background:white;border:1px solid #e4eaf3;border-radius:17px;padding:20px;margin:14px 0;box-shadow:0 5px 20px #13264b0a;transition:transform .24s,box-shadow .24s,border-color .24s;animation:rise .45s ease both}.card:hover{transform:translateY(-3px);box-shadow:0 12px 30px #13264b15;border-color:#c9d9f3}.num{font-size:28px;font-weight:bold;color:#1d5fd1;margin-top:8px;font-variant-numeric:tabular-nums}.metric{display:flex;align-items:center;justify-content:space-between;gap:12px}.metric-icon{width:42px;height:42px;border-radius:13px;background:#eaf1ff;display:grid;place-items:center;font-size:21px}table{width:100%;border-collapse:collapse;background:#fff;border-radius:14px;overflow:hidden}td,th{text-align:right;padding:13px;border-bottom:1px solid #edf1f7;white-space:nowrap}th{background:#f5f8fd;color:#465879;font-size:13px}tr{transition:background .18s}tbody tr:hover{background:#f7faff}a{color:#245ecb;text-decoration:none}input,select,textarea,button{padding:11px 14px;border:1px solid #d5deeb;border-radius:10px;font:inherit;max-width:100%}input:focus,select:focus,textarea:focus{outline:3px solid #245ecb20;border-color:#6b96df}textarea{width:100%;min-height:120px;resize:vertical}button{background:#245ecb;color:#fff;border:0;cursor:pointer;transition:filter .2s,transform .2s,box-shadow .2s}button:hover{filter:brightness(1.07);transform:translateY(-1px);box-shadow:0 5px 14px #245ecb30}.success{background:#16834a!important;color:#fff!important}.danger{background:#b83232!important;color:#fff!important}.primary{background:#245ecb!important;color:#fff!important}.neutral{background:#edf2fa!important;color:#294064!important}.side .logout:hover{background:#a52a35}.form-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0}.form-row input,.form-row select{min-width:130px}.notice{padding:13px 16px;border-radius:12px;background:#eaf2ff;color:#174a9b;margin:14px 0;animation:rise .3s ease}.error{background:#fff0ef;color:#a52a21}.actions a{margin-inline:4px}.table-wrap{overflow:auto;border-radius:14px}.badge{display:inline-block;padding:5px 9px;border-radius:99px;background:#eaf1ff;color:#245ecb;font-size:12px}.badge.good{background:#e8f7ef;color:#147343}.badge.warn{background:#fff5df;color:#8a5a00}.badge.bad{background:#fff0ef;color:#a52a21}.bar{height:9px;background:#e8eef8;border-radius:99px;overflow:hidden;min-width:100px}.bar>span{display:block;height:100%;background:linear-gradient(90deg,#2c65c7,#55a0ef);border-radius:99px;transition:width .8s ease}.actions{display:flex;gap:7px;flex-wrap:wrap}.actions form{display:inline-flex}.section-title{display:flex;align-items:center;justify-content:space-between;gap:10px}.section-title h3{margin:0}.login{max-width:400px;margin:12vh auto}.login .card{padding:28px}.empty{padding:22px;text-align:center;color:#71809a}.fade{animation:rise .5s ease both}@keyframes rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}@keyframes pageIn{from{opacity:0;transform:translateY(7px)}to{opacity:1;transform:translateY(0)}}@media(max-width:850px){.layout{display:block}.side{width:100%;height:auto;position:relative;padding:12px}.side a{display:inline-flex;padding:8px;font-size:13px}.main{padding:14px}.top{padding:14px}.top h1{font-size:19px}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.card{padding:14px;margin:10px 0}td,th{padding:9px;font-size:12px}.side h2{margin:8px}.num{font-size:23px}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}

/* King of Kings — dark electric command theme */
@font-face{font-family:"Parastoo Print WOL";src:url("/assets/shafigh-mazar.ttf?v=2") format("truetype");font-style:normal;font-weight:400;font-display:swap}
:root{color-scheme:dark;--neon:#168bff;--neon2:#52c5ff;--surface:#0d1727;--surface2:#101e32;--edge:#1d3552;--ink:#eaf3ff;--muted2:#91a5bf}
html,body{background:#070b14;color:var(--ink);font-family:Tahoma,"Segoe UI",sans-serif}
html,body,button,input,select,textarea,option,table,th,td{font-family:Tahoma,"Segoe UI",sans-serif!important}
h1,h2,h3,h4,.brand-title,.login-brand-title{font-family:"Parastoo Print WOL",Tahoma,sans-serif!important}
body{background:radial-gradient(ellipse at 82% -12%,#0b2b50 0,transparent 36%),#070b14}
.side{width:274px;background:linear-gradient(180deg,#0b1424,#080e19);border-left:1px solid #1b2c45;box-shadow:-12px 0 44px #0005;padding:22px 16px}
.side-brand{display:flex;align-items:center;gap:12px;padding:8px 10px 22px;margin-bottom:16px;border-bottom:1px solid #1c2b43}
.brand-mark{width:48px;height:48px;display:grid;place-items:center;border:1px solid #168bff88;border-radius:15px;background:linear-gradient(145deg,#102b4c,#0b1729);font-size:25px;box-shadow:0 0 24px #0788ff2b}
.brand-title{font-size:19px;color:#f1f8ff}.brand-sub{font-size:11px;color:#8298b4;margin-top:5px}
.nav-caption{padding:10px 13px 6px;color:#59728f;font-size:10px}.side nav{display:grid;gap:5px}
.side nav a{min-height:45px;display:flex;align-items:center;gap:12px;padding:10px 12px;border:1px solid transparent;border-radius:12px;color:#a8bbd3;text-decoration:none;font-size:13px;transition:.22s}
.side nav a:hover,.side nav a.active{background:#102b47;border-color:#126ec2;color:#fff;box-shadow:inset -3px 0 0 #168bff,0 0 18px #0788ff12}
.nav-ico{width:25px;min-width:25px;text-align:center;font-size:18px}.nav-label{white-space:nowrap}
.side-footer{margin-top:24px;padding-top:14px;border-top:1px solid #1b2a40}.side .logout{display:flex;justify-content:center;gap:9px;background:#301721;border:1px solid #713047;color:#ffb9c9}
.main{padding:24px 28px 42px}.top{min-height:82px;background:linear-gradient(110deg,#0d1728,#101d31 68%,#0c1a2c);border:1px solid #203653;box-shadow:0 12px 36px #0003}
.top-start{display:flex;align-items:center;gap:14px}.top-actions{display:flex;align-items:center;gap:10px}.top-chip{display:flex;align-items:center;gap:8px;padding:9px 12px;border:1px solid #1f3b5d;border-radius:12px;background:#0a1728;color:#b8d5f3;font-size:12px}.live-dot{width:8px;height:8px;border-radius:50%;background:#20d99a;box-shadow:0 0 12px #20d99a}
.menu-toggle{width:42px;height:42px;display:grid;place-items:center;padding:0;background:#0d2742;border:1px solid #24517c;color:#a9d8ff;font-size:20px}
.card,.chart-card{background:linear-gradient(145deg,#101b2d,#0b1321 80%);border:1px solid #1c3552;border-radius:17px;box-shadow:0 10px 28px #0003,inset 0 1px #ffffff08;transition:.25s}
.card{position:relative;overflow:hidden}.card:before{content:"";position:absolute;inset:0 auto auto 12%;width:76%;height:1px;background:linear-gradient(90deg,transparent,#168bff88,transparent)}
.card:hover{transform:translateY(-3px);border-color:#167ed0;box-shadow:0 14px 34px #0005,0 0 22px #087cff19}
.num{color:#58baff;text-shadow:0 0 18px #168bff38;font-variant-numeric:tabular-nums}.metric-icon{background:linear-gradient(145deg,#12365b,#102238);border:1px solid #1c5b91;box-shadow:inset 0 0 14px #168bff17,0 0 16px #168bff12}
table{background:#0a1321;border:1px solid #1c3049;border-radius:13px}td,th{border-bottom:1px solid #1a2a40;color:#c5d5e8}th{background:#122139;color:#80bfff}tbody tr:hover{background:#10243a}
input,select,textarea,button{background:#0a1525;border:1px solid #29415e;color:#e6f2ff}input::placeholder,textarea::placeholder{color:#7188a4}input:focus,select:focus,textarea:focus{outline:3px solid #168bff24;border-color:#168bff;box-shadow:0 0 0 3px #168bff12}select option{background:#0d1727;color:#eaf3ff}
button,.primary{background:linear-gradient(110deg,#0877d7,#159eff);border:1px solid #299fff;color:#fff}button:hover{box-shadow:0 6px 20px #0788ff32}.success{background:linear-gradient(110deg,#087c59,#13a77b)!important;border-color:#1cc493!important}.danger{background:linear-gradient(110deg,#8d2940,#c53b55)!important;border-color:#d75a70!important}
.notice{background:#102b47;border:1px solid #1d5e92;color:#a9d8ff}.badge{background:#102d4c;border:1px solid #1e5b8b;color:#8dccff}.badge.good{background:#0d302a;border-color:#176d56;color:#72e6bb}.badge.warn{background:#392b12;border-color:#806020;color:#ffd47d}.badge.bad{background:#3a1721;border-color:#87334a;color:#ff9daf}
.bar{background:#1a2b41}.bar>span{background:linear-gradient(90deg,#0877d7,#52c5ff);box-shadow:0 0 12px #168bff77}
.chart-grid{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(260px,.85fr);gap:15px;margin:18px 0}.chart-card{padding:20px}.chart-card h3{margin:0 0 6px;color:#eaf4ff}.chart-sub{font-size:11px;color:#819ab7;margin-bottom:20px}.chart-row{display:grid;grid-template-columns:145px 1fr 62px;align-items:center;gap:12px;margin:15px 0;font-size:12px;color:#b7c9df}.chart-track{height:11px;border-radius:20px;background:#1a2b41;overflow:hidden}.chart-fill{height:100%;border-radius:20px;background:linear-gradient(90deg,#0877d7,#52c5ff);box-shadow:0 0 14px #168bff88}.chart-value{text-align:left;color:#70c5ff}.chart-note{padding:14px;border:1px solid #1b4163;background:#0b1c2e;border-radius:13px;color:#9eb8d4;font-size:12px;line-height:2}.chart-note strong{color:#62bdff;font-size:20px;display:block}.chart-note-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px}
.layout.sidebar-collapsed .side{width:82px;flex-basis:82px;padding-inline:12px}.layout.sidebar-collapsed .brand-copy,.layout.sidebar-collapsed .nav-label,.layout.sidebar-collapsed .nav-caption,.layout.sidebar-collapsed .logout-label{display:none}.layout.sidebar-collapsed .side-brand{justify-content:center;padding-inline:0}.layout.sidebar-collapsed .side nav a{justify-content:center;padding-inline:8px}
@media(max-width:980px){.main{padding:16px}.chart-grid{grid-template-columns:1fr}}@media(max-width:720px){.layout{display:block}.side{position:fixed;right:0;top:0;bottom:0;height:100dvh;width:274px;transform:translateX(105%);transition:transform .28s;z-index:30}.layout.mobile-open .side{transform:translateX(0)}.layout.sidebar-collapsed .side{width:274px;flex-basis:274px}.layout.sidebar-collapsed .brand-copy,.layout.sidebar-collapsed .nav-label,.layout.sidebar-collapsed .nav-caption,.layout.sidebar-collapsed .logout-label{display:initial}.layout.sidebar-collapsed .side-brand,.layout.sidebar-collapsed .side nav a{justify-content:flex-start}.main{padding:12px}.top h1{font-size:19px}.top-chip{display:none}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.card{padding:14px;margin:10px 0}.chart-row{grid-template-columns:105px 1fr 50px;gap:8px}.chart-card{padding:15px}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}

/* Smoother motion and responsive sidebar controls */
.side{position:sticky;transition:width .38s cubic-bezier(.22,.8,.25,1),flex-basis .38s cubic-bezier(.22,.8,.25,1),transform .42s cubic-bezier(.22,.8,.25,1),opacity .28s ease,padding .35s ease;will-change:width,transform}
.layout.sidebar-hidden .side{width:0;flex-basis:0;padding-left:0;padding-right:0;border:0;opacity:0;transform:translateX(18px);pointer-events:none;overflow:hidden}
.sidebar-close{position:relative;display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:38px;margin:0 0 12px;padding:7px 12px;border:1px solid #244c70;border-radius:11px;background:linear-gradient(110deg,#102b47,#0c1d31);color:#b9dcff;font-size:12px;transition:background .22s,border-color .22s,transform .22s,box-shadow .22s}
.sidebar-close:hover{background:#153b5e;border-color:#168bff;box-shadow:0 0 18px #168bff22;transform:translateY(-1px)}
.sidebar-backdrop{display:none}
.menu-toggle{transition:transform .28s cubic-bezier(.2,.8,.2,1),background .22s,box-shadow .22s}
.menu-toggle:active,.sidebar-close:active{transform:scale(.94)}
.card{animation:cardEnter .62s cubic-bezier(.2,.75,.25,1) both;transition:transform .32s cubic-bezier(.2,.8,.2,1),border-color .28s,box-shadow .32s}
.grid>.card:nth-child(2){animation-delay:.06s}.grid>.card:nth-child(3){animation-delay:.12s}.grid>.card:nth-child(4){animation-delay:.18s}.grid>.card:nth-child(5){animation-delay:.24s}.grid>.card:nth-child(6){animation-delay:.30s}
.chart-card{animation:cardEnter .68s cubic-bezier(.2,.75,.25,1) both}
.chart-fill,.bar>span{transition:width 1.15s cubic-bezier(.2,.75,.25,1)}
.metric-icon{transition:transform .3s cubic-bezier(.2,.8,.2,1),box-shadow .3s}
.card:hover .metric-icon{transform:translateY(-2px) scale(1.05);box-shadow:0 0 22px #168bff30}
@keyframes cardEnter{from{opacity:0;transform:translateY(18px) scale(.985);filter:blur(2px)}to{opacity:1;transform:translateY(0) scale(1);filter:blur(0)}}
@media(max-width:720px){
 .side{position:fixed;right:0;top:0;bottom:0;height:100dvh;width:min(86vw,310px);max-width:310px;transform:translateX(105%);transition:transform .4s cubic-bezier(.22,.8,.25,1),box-shadow .35s;z-index:40;overflow-y:auto;opacity:1;padding:18px 16px}
 .layout.mobile-open .side{transform:translateX(0);box-shadow:-18px 0 55px #0009}
 .layout.sidebar-hidden .side,.layout.sidebar-collapsed .side{width:min(86vw,310px);flex-basis:auto;padding:18px 16px;opacity:1;pointer-events:auto;transform:translateX(105%)}
 .layout.mobile-open .sidebar-backdrop{display:block;position:fixed;inset:0;background:#020711a8;backdrop-filter:blur(3px);z-index:35;animation:backdropIn .25s ease both}
 .sidebar-close{position:sticky;top:0;z-index:2;justify-content:center}
 .main{transition:filter .3s ease}
 .layout.mobile-open .main{filter:brightness(.72)}
}
@keyframes backdropIn{from{opacity:0}to{opacity:1}}
@media(prefers-reduced-motion:reduce){.side,.sidebar-close,.menu-toggle,.card,.chart-card,.chart-fill,.bar>span,.metric-icon{animation:none!important;transition:none!important}}

/* Balanced typography — desktop and mobile */
body{font-size:13.5px;line-height:1.75}
.top h1{font-size:clamp(18px,1.35vw,20px)}
.brand-title{font-size:17px}
.brand-sub,.muted,.chart-sub{font-size:12px}
.side nav a{font-size:12.5px;line-height:1.55}
.nav-caption{font-size:10px}
.card{font-size:13px;line-height:1.8}
.card h2{font-size:17px}.card h3,.section-title h3,.chart-card h3{font-size:15px}
.num{font-size:25px}
.metric-icon{font-size:19px}
.top-chip,.badge,.chart-note{font-size:11.5px}
button,input,select,textarea{font-size:13px}
td,th{font-size:12.5px;line-height:1.65}
@media(max-width:720px){
 body{font-size:12.75px;line-height:1.7}
 .main{padding:12px}
 .top{gap:9px;padding:12px 13px}
 .top h1{font-size:17px;line-height:1.5}
 .brand-title{font-size:16px}
 .brand-sub,.muted,.chart-sub{font-size:11px}
 .side nav a{font-size:12.5px;min-height:42px;padding:9px 10px}
 .nav-caption{font-size:9.5px}
 .card{font-size:12.5px;line-height:1.75;padding:13px}
 .card h2{font-size:15.5px}.card h3,.section-title h3,.chart-card h3{font-size:14px}
 .num{font-size:22px}
 .metric-icon{font-size:18px;width:38px;height:38px}
 .top-chip,.badge,.chart-note{font-size:10.5px}
 button,input,select,textarea{font-size:12.5px;padding:10px 12px}
 td,th{font-size:11.5px;padding:8px;line-height:1.6}
 .chart-row{font-size:11px}
 .sidebar-close{font-size:12px}
}
@media(min-width:721px) and (max-width:1100px){
 body{font-size:13px}
 .main{padding:18px}
 .top h1{font-size:18px}
 .card{padding:16px}
 .num{font-size:23px}
}

/* Channel management — polished responsive form and accessible toggles */
.channel-card{padding:clamp(17px,2.4vw,27px)}
.channel-heading{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:22px;padding-bottom:17px;border-bottom:1px solid #203650}
.channel-heading h3{margin:4px 0 5px;font-size:18px!important;color:#f0f7ff}
.channel-heading p{margin:0;color:#91a5bf;font-size:12px}
.channel-kicker{color:#56baff;font-size:10px;letter-spacing:.04em}
.channel-heading-icon{width:48px;height:48px;display:grid;place-items:center;flex:none;border-radius:15px;background:linear-gradient(145deg,#12395e,#0b1c30);border:1px solid #21669c;box-shadow:0 0 22px #168bff1b;font-size:23px}
.channel-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px}
.channel-field{display:flex;flex-direction:column;gap:7px;min-width:0;color:#cfe0f3;font-size:12px}
.channel-field>span{font-weight:700;color:#cfe4fb}
.channel-field input{width:100%;min-height:47px;border-radius:12px;background:#091525;border:1px solid #294563;padding:11px 14px;transition:border-color .2s,box-shadow .2s,background .2s}
.channel-field input:focus{background:#0b1b2e;border-color:#168bff;box-shadow:0 0 0 3px #168bff19;outline:0}
.channel-field small,.channel-option-copy small{color:#7f95b0;font-size:10.5px;line-height:1.7}
.channel-field-wide{grid-column:1/-1}
.channel-options-title{margin:22px 0 10px;color:#b9d5f1;font-size:12px;font-weight:700}
.channel-options{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.channel-option{position:relative;display:flex;align-items:center;gap:10px;min-width:0;min-height:76px;padding:12px;border:1px solid #263e5b;border-radius:14px;background:linear-gradient(145deg,#101f33,#0a1524);cursor:pointer;transition:border-color .22s,background .22s,transform .22s,box-shadow .22s}
.channel-option:hover{border-color:#287fc0;background:linear-gradient(145deg,#132b45,#0b192a);transform:translateY(-2px)}
.channel-option input{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}
.channel-option-icon{width:34px;height:34px;display:grid;place-items:center;flex:none;border-radius:10px;background:#142b43;border:1px solid #294d70;font-size:16px}
.channel-option-copy{display:flex;flex:1;min-width:0;flex-direction:column;gap:3px}
.channel-option-copy b{font-size:11.5px;color:#dcecff}
.channel-check{width:21px;height:21px;display:grid;place-items:center;flex:none;border:1px solid #49617d;border-radius:7px;color:transparent;background:#091525;font-size:13px;font-weight:900;transition:all .2s}
.channel-option:has(input:checked){border-color:#167fd0;background:linear-gradient(145deg,#102c48,#0c1c2e);box-shadow:inset 0 0 0 1px #168bff22,0 0 18px #168bff12}
.channel-option:has(input:checked) .channel-check{background:linear-gradient(145deg,#0877d7,#159eff);border-color:#52baff;color:#fff;box-shadow:0 0 12px #168bff55}
.channel-option:has(input:focus-visible){outline:2px solid #52baff;outline-offset:3px}
.channel-form-actions{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:20px;padding-top:16px;border-top:1px solid #1d3048}
.channel-form-hint{color:#7f95b0;font-size:10.5px}
.channel-submit{min-width:145px;min-height:44px;border-radius:12px;font-size:12.5px;box-shadow:0 5px 18px #087cff25}
.channel-submit span{font-size:17px;vertical-align:-1px;margin-left:5px}
.channel-list-card .section-title{margin-bottom:15px}
.channel-list-card .table-wrap{border:1px solid #1d3048}
.channel-list-card table{min-width:650px}
.channel-list-card td:last-child form{margin:0}
.channel-list-card td:last-child button{padding:7px 11px;font-size:11px;border-radius:9px}
@media(max-width:720px){
 .channel-card{padding:15px!important}
 .channel-heading{margin-bottom:16px;padding-bottom:13px}
 .channel-heading h3{font-size:16px!important}
 .channel-heading p{max-width:245px;font-size:10.5px}
 .channel-heading-icon{width:41px;height:41px;border-radius:13px;font-size:20px}
 .channel-fields{grid-template-columns:1fr;gap:12px}
 .channel-field-wide{grid-column:auto}
 .channel-field{font-size:11.5px;gap:6px}
 .channel-field input{min-height:44px;font-size:12px;padding:10px 12px}
 .channel-field small,.channel-option-copy small{font-size:9.5px}
 .channel-options-title{margin:17px 0 9px}
 .channel-options{grid-template-columns:1fr;gap:8px}
 .channel-option{min-height:62px;padding:9px 11px;border-radius:12px}
 .channel-option-icon{width:32px;height:32px}
 .channel-option-copy b{font-size:11px}
 .channel-check{width:22px;height:22px}
 .channel-form-actions{align-items:stretch;flex-direction:column-reverse;gap:9px;margin-top:15px;padding-top:13px}
 .channel-submit{width:100%;min-height:43px}
 .channel-form-hint{text-align:center}
 .channel-list-card{padding:13px!important}
}
@media(min-width:721px) and (max-width:1050px){.channel-options{grid-template-columns:1fr 1fr}.channel-option:last-child{grid-column:1/-1}}
@media(prefers-reduced-motion:reduce){.channel-option,.channel-field input,.channel-check{transition:none!important}}

/* Diplomacy management responsive layout */
.diplomacy-create-card{padding:clamp(17px,2.4vw,27px)}
.diplomacy-heading{display:flex;align-items:center;justify-content:space-between;gap:15px;margin-bottom:21px;padding-bottom:16px;border-bottom:1px solid #203650}
.diplomacy-heading h3{margin:4px 0 5px;font-size:18px!important;color:#f0f7ff}
.diplomacy-heading p{margin:0;color:#91a5bf;font-size:12px}
.diplomacy-kicker{font-size:10px;color:#56baff}
.diplomacy-heading-icon{width:47px;height:47px;display:grid;place-items:center;flex:none;border-radius:15px;background:linear-gradient(145deg,#12395e,#0b1c30);border:1px solid #21669c;box-shadow:0 0 22px #168bff1b;font-size:22px}
.diplomacy-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px;align-items:end}
.diplomacy-field{display:flex;flex-direction:column;gap:7px;min-width:0;color:#cfe4fb;font-size:12px;font-weight:700}
.diplomacy-field select{width:100%;min-width:0;min-height:49px;padding:10px 38px 10px 13px;border:1px solid #294563;border-radius:12px;background-color:#091525;color:#dcecff;font:inherit;font-weight:500;cursor:pointer;transition:border-color .2s,box-shadow .2s,background .2s}
.diplomacy-field select:focus{outline:0;border-color:#168bff;background-color:#0b1b2e;box-shadow:0 0 0 3px #168bff19}
.diplomacy-field select option{background:#0d1b2d;color:#e5f1ff}
.diplomacy-submit-wrap{display:flex;justify-content:flex-start}
.diplomacy-submit{min-height:47px;min-width:145px;border-radius:12px;font-size:12.5px;box-shadow:0 5px 18px #087cff25}
.diplomacy-submit span{margin-right:8px;font-size:16px}
.diplomacy-list-card .section-title{margin-bottom:14px}
.diplomacy-list-card .table-wrap{border:1px solid #1d3048;border-radius:14px}
.diplomacy-list-card table{min-width:650px}
.diplomacy-list-card td:last-child form{margin:0}
.diplomacy-list-card td:last-child button{padding:7px 10px;border-radius:9px;font-size:11px}
.relation-kind-pill,.relation-status-pill{display:inline-flex;align-items:center;justify-content:center;min-width:66px;padding:5px 10px;border-radius:999px;border:1px solid #31506e;background:#132840;color:#b9dcff;font-size:10.5px;white-space:nowrap}
.relation-status-pill.active{border-color:#176e5b;background:#0d302a;color:#70e1bd}
.relation-status-pill.ended{border-color:#53627a;background:#202b3b;color:#b5c3d6}
@media(max-width:720px){
 .diplomacy-create-card{padding:15px!important}
 .diplomacy-heading{margin-bottom:15px;padding-bottom:13px}
 .diplomacy-heading h3{font-size:16px!important}
 .diplomacy-heading p{font-size:10.5px}
 .diplomacy-heading-icon{width:41px;height:41px;border-radius:13px;font-size:20px}
 .diplomacy-form{grid-template-columns:1fr;gap:11px}
 .diplomacy-field{font-size:11.5px;gap:6px}
 .diplomacy-field select{min-height:45px;padding:9px 35px 9px 11px;font-size:12px}
 .diplomacy-submit-wrap{display:block}
 .diplomacy-submit{width:100%;min-height:44px}
 .diplomacy-list-card{padding:13px!important}
 .diplomacy-list-card .section-title{gap:8px;align-items:center}
 .diplomacy-list-card .section-title h3{font-size:13px}
}
@media(prefers-reduced-motion:reduce){.diplomacy-field select{transition:none!important}}

/* Unified panel typography, spacing and resource cards */
:root{--font-body:Tahoma,"Segoe UI",Arial,sans-serif;--font-heading:"Parastoo Print WOL",Tahoma,Arial,sans-serif}
html,body{font-family:var(--font-body)!important;font-size:14px;line-height:1.85}
body,button,input,select,textarea,option,table,th,td,p,span,label,small,strong,b,li,a,.muted,.badge,.top-chip,.nav-caption,.side nav a{font-family:var(--font-body)!important}
h1,h2,h3,h4,h5,h6,.brand-title,.section-title,.chart-card h3{font-family:var(--font-heading)!important;font-weight:400;line-height:1.65;letter-spacing:0}
p{margin-top:8px;margin-bottom:8px;line-height:1.9}
.card h2{font-size:18px}.card h3,.section-title h3,.chart-card h3{font-size:16px;margin:0 0 12px}
.top h1{font-size:clamp(18px,1.5vw,21px);line-height:1.6}
.side nav a{line-height:1.8}
input,select,textarea,button{line-height:1.6}
td,th{line-height:1.8;vertical-align:middle}
.grid,.chart-grid{align-items:stretch}
.resource-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(225px,1fr));gap:16px;margin:22px 0}
.resource-card{display:flex;flex-direction:column;justify-content:space-between;gap:12px;min-width:0;min-height:155px;margin:0;padding:19px 20px;background:linear-gradient(145deg,#101e31,#0b1524);border:1px solid #203b5a;border-radius:20px;box-shadow:0 8px 25px #0002}
.resource-head{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
.resource-name{display:flex;align-items:center;gap:9px;min-width:0;color:#e3efff;font-size:14px;font-weight:700}
.resource-name>span:last-child{overflow-wrap:normal;word-break:normal;white-space:normal}
.resource-emoji{display:grid;place-items:center;flex:none;width:36px;height:36px;border-radius:11px;background:#142b45;border:1px solid #28547b;font-size:19px}
.resource-unit{flex:none;padding:5px 10px;border:1px solid #28517a;border-radius:9px;background:#102842;color:#a8d7ff;font-size:11px;white-space:nowrap}
.resource-meta{display:flex;align-items:center;gap:8px}
.resource-importance{display:inline-flex;align-items:center;gap:6px;padding:4px 9px;border-radius:8px;background:#10243a;border:1px solid #254b70;color:#8fb4d8;font-size:10.5px}
.resource-importance b{color:#65bdff;font-size:11px}
.resource-value{align-self:flex-end;margin-top:auto;color:#63bdff;font-size:clamp(23px,2vw,29px);font-weight:700;line-height:1.35;letter-spacing:.01em;font-variant-numeric:tabular-nums;text-shadow:0 0 18px #168bff28;overflow-wrap:anywhere}
.economy-note{padding:20px 22px}
@media(max-width:720px){
 html,body{font-size:13px;line-height:1.8}
 .top h1{font-size:17px}
 .card h2{font-size:16px}.card h3,.section-title h3,.chart-card h3{font-size:14.5px}
 .resource-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:16px 0}
 .resource-card{min-height:136px;padding:12px;gap:9px;border-radius:16px}
 .resource-name{gap:6px;font-size:11.5px}
 .resource-emoji{width:29px;height:29px;border-radius:9px;font-size:16px}
 .resource-unit{padding:4px 7px;font-size:9.5px}
 .resource-importance{padding:4px 7px;font-size:9px}
 .resource-importance b{font-size:9.5px}
 .resource-value{font-size:clamp(18px,5.2vw,23px)}
 .economy-note{padding:14px}
 .card{line-height:1.8}
 p{line-height:1.85}
}
@media(max-width:360px){.resource-grid{grid-template-columns:1fr}.resource-card{min-height:120px}}
@media(min-width:721px) and (max-width:1100px){.resource-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}}

/* Persian typography integrity: never split words or add artificial letter gaps */
html[dir="rtl"] body,
html[dir="rtl"] body * {
  word-break: normal;
  overflow-wrap: break-word;
  letter-spacing: normal;
  font-kerning: normal;
  font-feature-settings: normal;
}
html[dir="rtl"] h1,
html[dir="rtl"] h2,
html[dir="rtl"] h3,
html[dir="rtl"] h4,
html[dir="rtl"] p,
html[dir="rtl"] label,
html[dir="rtl"] a,
html[dir="rtl"] button,
html[dir="rtl"] th,
html[dir="rtl"] td,
html[dir="rtl"] .nav-label,
html[dir="rtl"] .resource-name,
html[dir="rtl"] .resource-name > span:last-child {
  word-break: keep-all;
  overflow-wrap: normal;
  letter-spacing: normal !important;
  white-space: normal;
}
html[dir="rtl"] .resource-name { flex: 1 1 auto; }
html[dir="rtl"] .resource-name > span:last-child { min-width: 0; }
html[dir="rtl"] .resource-value {
  direction: ltr;
  unicode-bidi: isolate;
  word-break: normal;
  overflow-wrap: anywhere;
  letter-spacing: normal;
}

/* Final RTL text rendering and native dropdown typography */
html[dir="rtl"], html[dir="rtl"] body {
  direction: rtl;
  text-rendering: optimizeLegibility;
  -webkit-font-smoothing: antialiased;
}
html[dir="rtl"] body,
html[dir="rtl"] body :not(h1):not(h2):not(h3):not(h4):not(h5):not(h6):not(.brand-title):not(.section-title) {
  word-break: normal !important;
  overflow-wrap: normal !important;
  letter-spacing: 0 !important;
  font-kerning: normal;
}
html[dir="rtl"] p,
html[dir="rtl"] label,
html[dir="rtl"] a,
html[dir="rtl"] button,
html[dir="rtl"] th,
html[dir="rtl"] td,
html[dir="rtl"] .nav-label,
html[dir="rtl"] .resource-name,
html[dir="rtl"] .resource-name > span:last-child {
  white-space: normal;
  word-break: normal !important;
  overflow-wrap: normal !important;
  letter-spacing: 0 !important;
}
html[dir="rtl"] select,
html[dir="rtl"] select option,
html[dir="rtl"] input,
html[dir="rtl"] textarea {
  font-family: Tahoma, "Segoe UI", Arial, sans-serif !important;
  direction: rtl;
  text-align: right;
  letter-spacing: 0 !important;
  word-break: normal !important;
  overflow-wrap: normal !important;
}
html[dir="rtl"] select {
  color-scheme: dark;
  line-height: 1.8;
}
html[dir="rtl"] select option {
  background-color: #0d1b2d;
  color: #e5f1ff;
  padding: 8px;
}
html[dir="rtl"] .resource-name { flex: 1 1 auto; }
html[dir="rtl"] .resource-name > span:last-child { min-width: 0; }
html[dir="rtl"] .resource-value {
  direction: ltr;
  unicode-bidi: isolate;
  word-break: normal !important;
  overflow-wrap: anywhere !important;
  letter-spacing: 0 !important;
}

/* Sidebar drawer typography: use the uploaded Persian display font */
html[dir="rtl"] .side nav a,
html[dir="rtl"] .side nav a .nav-label,
html[dir="rtl"] .sidebar-close,
html[dir="rtl"] .sidebar-close span {
  font-family: "Parastoo Print WOL", Tahoma, Arial, sans-serif !important;
  font-kerning: normal;
  letter-spacing: 0 !important;
  word-break: normal !important;
  overflow-wrap: normal !important;
}
html[dir="rtl"] .side nav a .nav-label {
  display: inline-block;
  max-width: 100%;
  white-space: normal;
  line-height: 1.9;
}
html[dir="rtl"] .resource-name > span:last-child {
  overflow-wrap: normal !important;
  word-break: normal !important;
  letter-spacing: 0 !important;
}

/* Mobile viewport and text autosizing guard */
html {
  width: 100%;
  max-width: 100%;
  overflow-x: clip;
  -webkit-text-size-adjust: 100% !important;
  text-size-adjust: 100% !important;
}
body {
  width: 100%;
  max-width: 100%;
  overflow-x: clip !important;
  -webkit-text-size-adjust: 100% !important;
  text-size-adjust: 100% !important;
}
.layout, .main, .top, .top-start, .top-actions, .resource-grid, .resource-card {
  min-width: 0;
  max-width: 100%;
}
@media (max-width: 720px) {
  html, body { font-size: 13px !important; }
  .main { width: 100%; max-width: 100vw; padding: 12px !important; }
  .top {
    width: 100%;
    max-width: 100%;
    min-width: 0;
    padding: 12px !important;
    gap: 8px;
    flex-wrap: wrap;
  }
  .top-start { flex: 1 1 100%; min-width: 0; gap: 9px; }
  .top-start > div { min-width: 0; }
  .top h1 { font-size: 17px !important; line-height: 1.55 !important; }
  .top .muted { font-size: 11px !important; line-height: 1.7 !important; }
  .top-actions { max-width: 100%; flex-wrap: wrap; }
  .badge, .top-chip { font-size: 10.5px !important; }
  .resource-grid {
    width: 100%;
    max-width: 100%;
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    gap: 10px !important;
  }
  .resource-card { width: 100%; min-width: 0; padding: 12px !important; }
  .resource-name { min-width: 0; font-size: 11.5px !important; }
  .resource-name > span:last-child { min-width: 0; font-size: 11.5px !important; }
  .resource-unit, .resource-importance { font-size: 9.5px !important; }
  .resource-value { font-size: 21px !important; }
  .card h2 { font-size: 15.5px !important; }
  .card h3, .section-title h3, .chart-card h3 { font-size: 14px !important; }
  button, input, select, textarea { font-size: 12.5px !important; }
}
@media (min-width: 721px) {
  html, body { font-size: 13.5px !important; }
  .top h1 { font-size: 20px !important; }
}

/* Persian/Arabic OpenType shaping for display headings */
html[lang="fa"] h1,
html[lang="fa"] h2,
html[lang="fa"] h3,
html[lang="fa"] h4,
html[lang="fa"] h5,
html[lang="fa"] h6,
html[lang="fa"] .brand-title,
html[lang="fa"] .section-title,
html[lang="fa"] .chart-card h3 {
  font-kerning: normal !important;
  font-variant-ligatures: contextual common-ligatures !important;
  font-feature-settings: "kern" 1, "liga" 1, "clig" 1, "calt" 1, "rlig" 1, "ccmp" 1, "locl" 1, "mark" 1, "mkmk" 1 !important;
  letter-spacing: 0 !important;
  word-spacing: normal !important;
  text-rendering: optimizeLegibility;
  direction: rtl;
  unicode-bidi: plaintext;
}
/* Balanced professional typography scale — desktop and mobile */
html,body{font-size:14.5px!important;line-height:1.8}
.side nav a{font-size:14px!important;line-height:1.75;min-height:49px;padding:11px 13px}
.side nav{gap:7px}
.nav-label{font-size:14px}
.nav-ico{font-size:20px;width:28px;min-width:28px}
.nav-caption{font-size:11.5px!important;padding:12px 13px 7px}
.brand-title{font-size:19px!important;line-height:1.65}
.brand-sub{font-size:12px!important;line-height:1.7}
.side-brand{gap:13px}
.top h1{font-size:21px!important;line-height:1.6}
.card{font-size:14px;line-height:1.85}
.card h2{font-size:18px!important;line-height:1.65}
.card h3,.section-title h3,.chart-card h3{font-size:16px!important;line-height:1.7}
button,input,select,textarea{font-size:14px!important;line-height:1.65}
td,th{font-size:13.5px;line-height:1.75}
.badge,.top-chip,.chart-note{font-size:12px}
@media(max-width:720px){
 html,body{font-size:14px!important;line-height:1.8}
 .side nav{gap:7px}
 .side nav a{font-size:14px!important;min-height:48px;padding:10px 12px;line-height:1.7}
 .nav-label{font-size:14px}
 .nav-ico{font-size:20px;width:28px;min-width:28px}
 .nav-caption{font-size:11px!important;padding:11px 12px 7px}
 .brand-title{font-size:18px!important}
 .brand-sub{font-size:11.5px!important}
 .top h1{font-size:18px!important}
 .card{font-size:13.5px;line-height:1.8}
 .card h2{font-size:17px!important}
 .card h3,.section-title h3,.chart-card h3{font-size:15px!important}
 button,input,select,textarea{font-size:13.5px!important}
 td,th{font-size:12.5px;line-height:1.7}
 .badge,.top-chip,.chart-note{font-size:11px}
}
/* Use one clean, standard font throughout the admin panel */
html,body,button,input,select,textarea,option,table,th,td,
h1,h2,h3,h4,h5,h6,.brand-title,.brand-sub,.nav-caption,.side nav a,
.card,.top,.badge,.muted {
  font-family:Tahoma,Arial,sans-serif!important;
}

/* Approved King of Kings admin refresh: calm grey/blue, system theme, compact motion */
:root{
 --kok-bg:#f1f3f6;--kok-panel:#fff;--kok-panel-2:#f7f9fc;--kok-sidebar:#e9edf2;
 --kok-edge:#dce2e9;--kok-ink:#202a36;--kok-muted:#69798b;--kok-blue:#4b83bd;
 --kok-blue-soft:#e5eff9;--kok-blue-light:#91bce8;--kok-shadow:0 8px 26px #26384b0d;
 --kok-hover:#edf4fb;--kok-input:#fff;--kok-table-head:#edf2f7;--kok-good:#e8f4ed;
 color-scheme:light;
}
@media(prefers-color-scheme:dark){
 :root{
  --kok-bg:#17191e;--kok-panel:#222832;--kok-panel-2:#292e38;--kok-sidebar:#202630;
  --kok-edge:#394351;--kok-ink:#edf2f8;--kok-muted:#aab5c2;--kok-blue:#4b83bd;
  --kok-blue-soft:#26394e;--kok-blue-light:#91bce8;--kok-shadow:0 9px 28px #0003;
  --kok-hover:#303b49;--kok-input:#202630;--kok-table-head:#303947;--kok-good:#193b31;
  color-scheme:dark;
 }
}
html,body{background:var(--kok-bg)!important;color:var(--kok-ink)!important}
body{background-image:none!important}
.layout{background:var(--kok-bg)}
.side{width:274px;flex:0 0 274px;background:var(--kok-sidebar)!important;color:var(--kok-ink)!important;border-left:1px solid var(--kok-edge);box-shadow:var(--kok-shadow);padding:20px 15px}
.side-brand{border-bottom-color:var(--kok-edge)}
.brand-mark,.metric-icon,.channel-heading-icon,.diplomacy-heading-icon{background:var(--kok-blue-soft)!important;border-color:#4b83bd55!important;box-shadow:none!important;color:var(--kok-blue)!important}
.brand-title{color:var(--kok-ink)!important}.brand-sub,.nav-caption{color:var(--kok-muted)!important}
.side nav a{color:var(--kok-ink)!important;border-color:transparent!important;box-shadow:none!important}
.side nav a:hover,.side nav a.active{background:var(--kok-blue-soft)!important;border-color:#4b83bd55!important;color:var(--kok-ink)!important;box-shadow:inset -3px 0 0 var(--kok-blue)!important;transform:none}
.side .logout{background:#f8e9eb!important;color:#9e3946!important;border-color:#edcbd0!important}
.main{background:transparent;padding:24px 28px 42px;animation:kokFade .32s ease both}
.top{background:var(--kok-panel)!important;border:1px solid var(--kok-edge)!important;box-shadow:var(--kok-shadow)!important;border-radius:16px;min-height:78px}
.top h1{color:var(--kok-ink)}
.muted,.chart-sub,.channel-field small,.channel-option-copy small{color:var(--kok-muted)!important}
.top-chip,.admin-profile,.top-action-link{background:var(--kok-panel-2)!important;border:1px solid var(--kok-edge)!important;color:var(--kok-ink)!important}
.top-action-link{display:inline-flex;align-items:center;gap:7px;padding:9px 12px;border-radius:11px;font-size:12px;text-decoration:none}
.top-action-link:hover{background:var(--kok-blue-soft)!important;border-color:var(--kok-blue)!important}
.admin-profile{display:flex;align-items:center;gap:9px;padding:6px 11px;border-radius:12px}
.admin-avatar{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:var(--kok-blue-soft);color:var(--kok-blue);font-size:18px}
.admin-profile b,.admin-profile small{display:block}.admin-profile b{font-size:12px;color:var(--kok-ink)}.admin-profile small{font-size:10px;color:var(--kok-muted)}
.card,.chart-card{background:var(--kok-panel)!important;border:1px solid var(--kok-edge)!important;box-shadow:var(--kok-shadow)!important;color:var(--kok-ink)!important;border-radius:15px}
.card:before{display:none}
.card:hover{transform:translateY(-2px);border-color:#4b83bd88!important;box-shadow:0 12px 28px #4b83bd16!important}
.card h2,.card h3,.chart-card h3,.section-title h3{color:var(--kok-ink)!important}
.num{color:var(--kok-blue)!important;text-shadow:none!important}
.metric-icon{color:var(--kok-blue)!important}
.chart-grid{gap:16px}.chart-card{padding:20px}
.chart-track,.bar{background:var(--kok-panel-2)!important;border:1px solid var(--kok-edge)}
.chart-fill,.bar>span{background:linear-gradient(90deg,#4b83bd,#91bce8)!important;box-shadow:0 0 10px #4b83bd44!important}
.chart-value{color:var(--kok-blue-light)!important}
.chart-note{background:var(--kok-panel-2)!important;border-color:var(--kok-edge)!important;color:var(--kok-muted)!important}
.chart-note strong{color:var(--kok-blue)!important}
table{background:var(--kok-panel)!important;border:1px solid var(--kok-edge)!important}
td,th{color:var(--kok-ink)!important;border-bottom:1px solid var(--kok-edge)!important}
th{background:var(--kok-table-head)!important;color:var(--kok-muted)!important}
tbody tr:hover{background:var(--kok-hover)!important}
input,select,textarea{background:var(--kok-input)!important;border-color:var(--kok-edge)!important;color:var(--kok-ink)!important}
input::placeholder,textarea::placeholder{color:var(--kok-muted)!important}
select option{background:var(--kok-panel)!important;color:var(--kok-ink)!important}
button,.primary{background:var(--kok-blue)!important;border:1px solid var(--kok-blue)!important;color:#fff!important;box-shadow:none!important}
button:hover{background:#3d72a8!important;box-shadow:0 4px 13px #4b83bd30!important}
.neutral{background:var(--kok-blue-soft)!important;color:var(--kok-ink)!important;border-color:var(--kok-edge)!important}
.success{background:#23865f!important;border-color:#23865f!important}.danger{background:#b84958!important;border-color:#b84958!important}
.notice{background:var(--kok-blue-soft)!important;border:1px solid #4b83bd55!important;color:var(--kok-ink)!important}
.badge{background:var(--kok-blue-soft)!important;border-color:#4b83bd44!important;color:var(--kok-blue)!important}
.badge.good{background:var(--kok-good)!important;color:#27815f!important;border-color:#27815f44!important}
.badge.warn{background:#fff4df!important;color:#93651c!important;border-color:#e4c98d!important}
.badge.bad{background:#fbeaec!important;color:#a33d4b!important;border-color:#e9c2c8!important}
@media(prefers-color-scheme:dark){
 .side .logout{background:#3a252d!important;color:#ffbdc7!important;border-color:#62404a!important}
 .badge.warn{background:#40351f!important;color:#f1cd83!important;border-color:#66552d!important}
 .badge.bad{background:#42252c!important;color:#ffb5c0!important;border-color:#70404a!important}
 .badge.good{background:#1b3b32!important;color:#8ce0bd!important;border-color:#2b6653!important}
}
.layout.sidebar-collapsed .side{width:82px;flex-basis:82px;padding-inline:12px}
.layout.sidebar-collapsed .brand-copy,.layout.sidebar-collapsed .nav-label,.layout.sidebar-collapsed .nav-caption,.layout.sidebar-collapsed .logout-label{display:none}
.layout.sidebar-collapsed .side-brand{justify-content:center;padding-inline:0}
.layout.sidebar-collapsed .side nav a{justify-content:center;padding-inline:8px}
.layout.sidebar-hidden .side{width:0;flex-basis:0;padding-inline:0;border:0;opacity:0;overflow:hidden}
.sidebar-close{background:var(--kok-panel-2)!important;color:var(--kok-ink)!important;border-color:var(--kok-edge)!important}
.menu-toggle{background:var(--kok-blue-soft)!important;color:var(--kok-blue)!important;border-color:#4b83bd66!important}
.kok-table-tools{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:0 0 12px}
.kok-table-search{width:min(340px,100%);min-height:40px;padding:9px 12px!important;border-radius:10px!important}
.kok-table-meta{font-size:11px;color:var(--kok-muted)}
.kok-table-pages{display:flex;align-items:center;gap:7px;margin-top:10px;flex-wrap:wrap}
.kok-table-pages button{padding:7px 11px!important;min-width:36px;border-radius:9px!important}
.kok-table-pages button:disabled{opacity:.42;cursor:not-allowed}
.kok-sortable{cursor:pointer;user-select:none}
.kok-sortable:after{content:"↕";display:inline-block;margin-inline-start:6px;color:var(--kok-muted);font-size:10px}
.kok-sortable[aria-sort="ascending"]:after{content:"↑";color:var(--kok-blue)}
.kok-sortable[aria-sort="descending"]:after{content:"↓";color:var(--kok-blue)}
@keyframes kokFade{from{opacity:0;transform:translateY(7px)}to{opacity:1;transform:translateY(0)}}
.card,.chart-card{animation:kokFade .38s ease both}
button,input,select,textarea,.side nav a,.top-action-link{transition:background-color .2s,border-color .2s,color .2s,box-shadow .2s,transform .2s}
@media(max-width:980px){.main{padding:16px}.chart-grid{grid-template-columns:1fr}}
@media(max-width:720px){
 .layout{display:block}
 .side{position:fixed;right:0;top:0;bottom:0;height:100dvh;width:min(86vw,310px);max-width:310px;flex:0 0 auto;transform:translateX(105%);transition:transform .28s ease,box-shadow .28s;z-index:40;overflow-y:auto;opacity:1;padding:18px 16px}
 .layout.mobile-open .side{transform:translateX(0);box-shadow:-18px 0 45px #0004}
 .layout.sidebar-collapsed .side,.layout.sidebar-hidden .side{width:min(86vw,310px);flex-basis:auto;padding:18px 16px;opacity:1;pointer-events:auto;transform:translateX(105%)}
 .layout.mobile-open .sidebar-backdrop{display:block;position:fixed;inset:0;background:#11182766;backdrop-filter:blur(2px);z-index:35;animation:kokFade .2s ease both}
 .main{padding:12px}
 .top{padding:12px;gap:9px}
 .top-actions{gap:7px;flex-wrap:wrap}
 .top-action-link{font-size:11px;padding:8px}
 .admin-profile{padding:5px 8px}
 .admin-profile small{display:none}
 .grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
 .card{padding:14px;margin:10px 0}
 .chart-card{padding:15px}
 .chart-row{grid-template-columns:105px 1fr 50px;gap:8px}
 .kok-table-search{width:100%}
}
@media(prefers-reduced-motion:reduce){.main,.card,.chart-card,.sidebar-backdrop{animation:none!important}.side,.card,.chart-card,button,input,select,textarea,.side nav a{transition:none!important}}

/* Fix: collapsed desktop sidebar must show icons only, never clipped labels */
@media(min-width:721px){
  .layout.sidebar-collapsed .side{
    width:82px!important;
    flex:0 0 82px!important;
    min-width:82px!important;
    padding:14px 10px!important;
    overflow-x:hidden!important;
  }
  html[dir="rtl"] .layout.sidebar-collapsed .side .brand-copy,
  html[dir="rtl"] .layout.sidebar-collapsed .side .nav-label,
  html[dir="rtl"] .layout.sidebar-collapsed .side .nav-caption,
  html[dir="rtl"] .layout.sidebar-collapsed .side .logout-label{
    display:none!important;
  }
  .layout.sidebar-collapsed .side .side-brand{
    justify-content:center!important;
    padding:8px 0 16px!important;
  }
  .layout.sidebar-collapsed .side nav a{
    width:100%;
    min-width:0;
    justify-content:center!important;
    gap:0!important;
    padding:10px 0!important;
    overflow:hidden;
  }
  .layout.sidebar-collapsed .side .nav-ico{
    flex:0 0 25px;
    width:25px;
    min-width:25px;
    text-align:center;
  }
  .layout.sidebar-collapsed .side .sidebar-close{
    width:40px!important;
    min-width:40px!important;
    min-height:40px;
    margin:0 auto 12px!important;
    padding:0!important;
    font-size:18px!important;
    gap:0!important;
  }
  .layout.sidebar-collapsed .side .sidebar-close span{
    display:none!important;
  }
  .layout.sidebar-collapsed .main{
    min-width:0;
    flex:1 1 0;
  }
}

/* Unified Parastoo Print WOL typography across every admin view */
@font-face{font-family:"Parastoo Print WOL";src:url("/assets/parastoo-print-wol.ttf?v=3") format("truetype");font-style:normal;font-weight:400;font-display:swap}
html[lang="fa"] body,html[lang="fa"] body *{font-family:"Parastoo Print WOL",Tahoma,"Segoe UI",Arial,sans-serif!important}
</style><div class="layout" id="adminLayout"><aside class="side"><button type="button" class="sidebar-close" id="sidebarClose" aria-label="بستن منو" title="بستن منو">✕ <span>بستن منو</span></button><div class="side-brand"><div class="brand-mark">♛</div><div class="brand-copy"><div class="brand-title">شاه شاهان</div><div class="brand-sub">مرکز فرماندهی امپراتوری</div></div></div><div class="nav-caption">مدیریت سامانه</div><nav>
<a href="/"><span class="nav-ico">🏠</span><span class="nav-label">نمای کلی</span></a><a href="/?tab=applications"><span class="nav-ico">📜</span><span class="nav-label">درخواست‌های فرمانروایی</span></a><a href="/?tab=players"><span class="nav-ico">👥</span><span class="nav-label">بازیکنان و قلمروها</span></a><a href="/?tab=economy"><span class="nav-ico">💰</span><span class="nav-label">اقتصاد و دارایی‌ها</span></a><a href="/?tab=market"><span class="nav-ico">💱</span><span class="nav-label">بازار و قراردادها</span></a><a href="/?tab=diplomacy"><span class="nav-ico">🤝</span><span class="nav-label">دیپلماسی</span></a><a href="/?tab=broadcast"><span class="nav-ico">📣</span><span class="nav-label">پیام همگانی</span></a><a href="/?tab=updates"><span class="nav-ico">🔔</span><span class="nav-label">اطلاعیه به‌روزرسانی</span></a><a href="/?tab=channels"><span class="nav-ico">📡</span><span class="nav-label">کانال‌ها</span></a><a href="/?tab=settings"><span class="nav-ico">⚙️</span><span class="nav-label">تنظیمات بازی</span></a><a href="/?tab=backup"><span class="nav-ico">💾</span><span class="nav-label">پشتیبان‌گیری و بازیابی</span></a><a href="/?tab=reports"><span class="nav-ico">📊</span><span class="nav-label">گزارش‌ها و رویدادها</span></a></nav><div class="side-footer"><a class="logout" href="/logout"><span>⏻</span><span class="logout-label">خروج امن</span></a></div></aside><div class="sidebar-backdrop" id="sidebarBackdrop" aria-hidden="true"></div><main class="main"><div class="top"><div class="top-start"><button type="button" class="menu-toggle" id="sidebarToggle" aria-label="باز و بسته کردن منو">☰</button><div><h1>{{ title }}</h1><p class="muted">سامانه مدیریتی بازی شاه شاهان · دوره قرون‌وسطی</p></div></div><div class="top-actions"><a class="top-action-link" href="/?tab=reports" aria-label="اعلان‌ها و گزارش‌ها" title="اعلان‌ها و گزارش‌ها">♧ <span>اعلان‌ها</span></a><span class="top-chip"><span class="live-dot"></span> سامانه مدیریت</span><span class="admin-profile"><span class="admin-avatar">♛</span><span><b>مدیر اصلی</b><small>دسترسی مالک سامانه</small></span></span></div></div>{% if notice %}<div class="notice">{{notice}}</div>{% endif %}{{ body|safe }}</main></div><script>(function(){
const layout=document.getElementById('adminLayout'),toggle=document.getElementById('sidebarToggle'),close=document.getElementById('sidebarClose'),backdrop=document.getElementById('sidebarBackdrop');
if(layout&&toggle&&close){
 const mobile=()=>window.matchMedia('(max-width:720px)').matches;
 const setExpanded=()=>toggle.setAttribute('aria-expanded',mobile()?String(layout.classList.contains('mobile-open')):String(!layout.classList.contains('sidebar-collapsed')));
 const shut=()=>{layout.classList.remove('mobile-open');if(!mobile())layout.classList.add('sidebar-collapsed');setExpanded()};
 toggle.addEventListener('click',()=>{if(mobile()){layout.classList.toggle('mobile-open')}else{layout.classList.toggle('sidebar-collapsed');layout.classList.remove('sidebar-hidden')}setExpanded()});
 close.addEventListener('click',shut);
 if(backdrop)backdrop.addEventListener('click',shut);
 document.addEventListener('keydown',e=>{if(e.key==='Escape')shut()});
 const mq=window.matchMedia('(max-width:720px)');
 const sync=()=>{layout.classList.remove('mobile-open','sidebar-hidden','sidebar-collapsed');setExpanded()};
 if(mq.addEventListener)mq.addEventListener('change',sync);
 document.querySelectorAll('.side nav a').forEach(a=>{const target=new URL(a.href,location.href),current=new URL(location.href);if(target.pathname===current.pathname&&(target.searchParams.get('tab')||'overview')===(current.searchParams.get('tab')||'overview'))a.classList.add('active');a.addEventListener('click',()=>{if(mobile())layout.classList.remove('mobile-open')})});
 setExpanded();
}
/* Search, sort and paginate existing admin tables without changing their server-side actions. */
document.querySelectorAll('.table-wrap table').forEach((table,index)=>{
 const body=table.tBodies[0];if(!body)return;
 let head=table.tHead;
 if(!head){const first=body.rows[0];if(!first)return;head=document.createElement('thead');head.appendChild(first);table.insertBefore(head,body)}
 const header=head.rows[0];if(!header||body.rows.length<2)return;
 const rows=Array.from(body.rows);let filtered=rows.slice(),page=0,sortColumn=-1,sortDirection=1;const pageSize=8;
 const wrap=table.parentElement,tools=document.createElement('div');tools.className='kok-table-tools';
 const search=document.createElement('input');search.type='search';search.className='kok-table-search';search.placeholder='جستجو در این جدول…';search.setAttribute('aria-label','جستجو در جدول');
 const meta=document.createElement('span');meta.className='kok-table-meta';
 tools.append(search,meta);wrap.insertBefore(tools,table);
 const pager=document.createElement('div');pager.className='kok-table-pages';pager.setAttribute('aria-label','صفحه‌بندی جدول');wrap.appendChild(pager);
 Array.from(header.cells).forEach((cell,column)=>{cell.classList.add('kok-sortable');cell.tabIndex=0;cell.setAttribute('role','button');const sort=()=>{sortDirection=sortColumn===column?-sortDirection:1;sortColumn=column;Array.from(header.cells).forEach((h,i)=>h.setAttribute('aria-sort',i===column?(sortDirection===1?'ascending':'descending'):'none'));filtered.sort((a,b)=>{const av=(a.cells[column]?.innerText||'').trim(),bv=(b.cells[column]?.innerText||'').trim();const an=Number(av.replace(/[^0-9.-]/g,'')),bn=Number(bv.replace(/[^0-9.-]/g,''));const numeric=av!==''&&bv!==''&&Number.isFinite(an)&&Number.isFinite(bn)&&/[0-9]/.test(av)&&/[0-9]/.test(bv);return (numeric?an-bn:av.localeCompare(bv,'fa',{numeric:true,sensitivity:'base'}))*sortDirection});page=0;render()};cell.addEventListener('click',sort);cell.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();sort()}})});
 function render(){rows.forEach(row=>row.hidden=true);const pages=Math.max(1,Math.ceil(filtered.length/pageSize));page=Math.min(page,pages-1);filtered.slice(page*pageSize,(page+1)*pageSize).forEach(row=>{row.hidden=false;body.appendChild(row)});meta.textContent=filtered.length+' ردیف · صفحه '+(page+1)+' از '+pages;pager.replaceChildren();const previous=document.createElement('button');previous.type='button';previous.className='neutral';previous.textContent='قبلی';previous.disabled=page===0;previous.addEventListener('click',()=>{page--;render()});const next=document.createElement('button');next.type='button';next.className='neutral';next.textContent='بعدی';next.disabled=page>=pages-1;next.addEventListener('click',()=>{page++;render()});pager.append(previous,next)}
 search.addEventListener('input',()=>{const q=search.value.trim().toLocaleLowerCase();filtered=rows.filter(row=>row.innerText.toLocaleLowerCase().includes(q));page=0;render()});
 render();
});
})();</script></html></html>"""
LOGIN = """<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ورود مدیر | شاه شاهان</title><style>
@font-face{font-family:"Parastoo Print WOL";src:url("/assets/shafigh-mazar.ttf?v=2") format("truetype");font-style:normal;font-weight:400;font-display:swap}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:28px;background:radial-gradient(ellipse at 18% 18%,#0b3156 0,transparent 36%),radial-gradient(ellipse at 88% 90%,#092342 0,transparent 30%),#070b14;color:#eaf3ff;font-family:Tahoma,"Segoe UI",sans-serif}.login-shell{width:min(980px,100%);min-height:570px;display:grid;grid-template-columns:1fr 1fr;overflow:hidden;border:1px solid #1e3d5d;border-radius:26px;background:#0b1422;box-shadow:0 28px 90px #0009,0 0 45px #087cff18;animation:loginIn .55s ease both}.login-form-side{padding:58px 54px;display:flex;flex-direction:column;justify-content:center}.login-form-side h2{font:30px "Parastoo Print WOL",Tahoma,sans-serif;margin:0 0 12px}.login-form-side p{color:#91a8c3;line-height:2;font-size:13px;margin:0 0 26px}.login-form-side input{width:100%;padding:15px 16px;margin:8px 0 14px;border-radius:12px;border:1px solid #29435f;background:#081321;color:#f2f8ff;font:18px Tahoma,sans-serif;letter-spacing:5px;text-align:center}.login-form-side input:focus{outline:3px solid #168bff24;border-color:#168bff}.login-form-side button{width:100%;padding:14px;border:1px solid #299fff;border-radius:12px;background:linear-gradient(110deg,#0877d7,#159eff);color:#fff;font:14px Tahoma,sans-serif;cursor:pointer;box-shadow:0 8px 24px #0788ff24}.login-error{padding:10px 12px;margin:0 0 12px;border:1px solid #843047;border-radius:10px;background:#3a1721;color:#ffb8c6;font-size:12px}.login-brand-side{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:42px;background:radial-gradient(circle at 50% 42%,#0d3760 0,#0a2039 34%,#091522 72%);border-right:1px solid #1d3b5b;overflow:hidden}.login-brand-side:before,.login-brand-side:after{content:"";position:absolute;width:360px;height:360px;border:1px solid #168bff2c;border-radius:50%;box-shadow:0 0 45px #168bff12,inset 0 0 45px #168bff0b}.login-brand-side:after{width:270px;height:270px;border-style:dashed;animation:slowSpin 38s linear infinite}.login-crest{position:relative;z-index:1;width:150px;height:150px;display:grid;place-items:center;border:1px solid #2a9fff;border-radius:42px;background:linear-gradient(145deg,#123b62,#0a1a2d);font-size:76px;color:#b8e4ff;box-shadow:0 0 55px #0788ff38,inset 0 0 32px #168bff20;text-shadow:0 0 25px #55bdff}.login-brand-title{position:relative;z-index:1;margin:28px 0 8px;font-size:31px;color:#f2f8ff;text-shadow:0 0 22px #168bff55}.login-brand-sub{position:relative;z-index:1;color:#8fb6d8;font-size:12px;letter-spacing:1px}.login-brand-line{position:relative;z-index:1;width:90px;height:2px;margin:22px 0;background:linear-gradient(90deg,transparent,#168bff,transparent);box-shadow:0 0 14px #168bff}.login-foot{margin-top:30px!important;font-size:11px!important;color:#627f9e!important}
@keyframes loginIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}@keyframes slowSpin{to{transform:rotate(360deg)}}@media(max-width:700px){body{padding:14px}.login-shell{grid-template-columns:1fr;min-height:0}.login-brand-side{grid-row:1;padding:30px 18px;min-height:240px;border-right:0;border-bottom:1px solid #1d3b5b}.login-crest{width:88px;height:88px;border-radius:25px;font-size:48px}.login-brand-title{font-size:24px;margin:16px 0 5px}.login-brand-side:before{width:230px;height:230px}.login-brand-side:after{width:175px;height:175px}.login-form-side{padding:30px 24px 36px}.login-form-side h2{font-size:25px}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}

/* Keep the verification and resend actions visually separated */
.login-form-side form{width:100%;margin:0}
.login-form-side form+form{margin-top:12px}
/* Compact, balanced login typography */
.login-form-side h2{font-size:clamp(22px,2.1vw,27px);line-height:1.5}
.login-form-side p{font-size:12.5px;line-height:1.9}
.login-form-side button{font-size:13px}
.login-brand-title{font-size:clamp(23px,2.2vw,28px)}
.login-brand-sub{font-size:11px}
@media(max-width:700px){
 .login-form-side h2{font-size:22px}
 .login-form-side p{font-size:12px}
 .login-form-side input{font-size:16px}
 .login-form-side button{font-size:12.5px}
 .login-brand-title{font-size:22px}
 .login-brand-sub{font-size:10.5px}
}

/* Unified Parastoo Print WOL typography across every admin view */
@font-face{font-family:"Parastoo Print WOL";src:url("/assets/parastoo-print-wol.ttf?v=3") format("truetype");font-style:normal;font-weight:400;font-display:swap}
html[lang="fa"] body,html[lang="fa"] body *{font-family:"Parastoo Print WOL",Tahoma,"Segoe UI",Arial,sans-serif!important}
</style><div class="login-shell"><section class="login-form-side"><h2>ورود امن مدیر</h2><p>برای ورود امن، کد تأیید رسمی را از گفت‌وگوی Verification Codes تلگرام دریافت کنید. کد فقط برای شماره ثبت‌شده مدیر اصلی ارسال می‌شود.</p>{% if error %}<div class="login-error">{{error}}</div>{% endif %}{% if not code_sent %}<form method="post"><input type="hidden" name="csrf" value="{{csrf}}"><input type="hidden" name="action" value="send"><button>ارسال کد رسمی تلگرام ←</button></form>{% else %}<div class="notice">کد به شماره {{phone_hint}} در گفت‌وگوی Verification Codes ارسال شد.</div><form method="post"><input type="hidden" name="csrf" value="{{csrf}}"><input type="hidden" name="action" value="verify"><input name="code" inputmode="numeric" pattern="[0-9]{4,8}" maxlength="8" placeholder="کد تأیید تلگرام" autocomplete="one-time-code" required><button>تأیید و ورود به فرماندهی ←</button></form><form method="post"><input type="hidden" name="csrf" value="{{csrf}}"><input type="hidden" name="action" value="send"><button class="neutral">ارسال مجدد کد</button></form>{% endif %}<p class="login-foot">احراز هویت با Telegram Gateway · شاه شاهان</p></section><section class="login-brand-side"><div class="login-crest">♛</div><div class="login-brand-title">شاه شاهان</div><div class="login-brand-sub">KING OF KINGS · IMPERIAL CONTROL</div><div class="login-brand-line"></div><div class="login-brand-sub">مرکز فرماندهی امپراتوری</div></section></div></html>"""


def create_app(bot=None):
    s = load()
    app = Flask(__name__)
    app.secret_key = s.session_secret
    app.config['MAX_CONTENT_LENGTH'] = 50 * 1024 * 1024
    public_url = (os.getenv("PUBLIC_BASE_URL") or "").strip().lower()
    app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax",
                      SESSION_COOKIE_SECURE=not public_url.startswith("http://"),
                      PERMANENT_SESSION_LIFETIME=timedelta(hours=8))
    app.wsgi_app = ProxyFix(app.wsgi_app, x_proto=1, x_host=1)

    def csrf_token():
        if "csrf" not in session:
            session["csrf"] = secrets.token_urlsafe(32)
        return session["csrf"]

    def verify_csrf():
        supplied = request.form.get("csrf", "")
        expected = session.get("csrf", "")
        if not expected or not hmac.compare_digest(supplied, expected):
            abort(400, "درخواست نامعتبر است؛ صفحه را تازه‌سازی کنید.")

    def owner(f):
        @wraps(f)
        def wrapped(*args, **kwargs):
            if not session.get("owner"):
                return redirect(url_for("login"))
            return f(*args, **kwargs)
        return wrapped

    def audit(conn, action, detail):
        conn.execute("INSERT INTO kok_audit(actor,action,detail) VALUES(%s,%s,%s::jsonb)",
                     (s.owner_id, action, json.dumps(detail, ensure_ascii=False)))

    def send_to_players(message):
        if bot is None:
            return 0, 0
        with connect() as c:
            recipients = c.execute("SELECT telegram_id FROM kok_players ORDER BY id").fetchall()
        sent = failed = 0
        for item in recipients:
            try:
                bot.send_message(int(item["telegram_id"]), message, parse_mode="HTML")
                sent += 1
            except Exception:
                failed += 1
        return sent, failed

    def send_to_channels(message, auto_only=True):
        if bot is None:
            return 0, 0
        with connect() as c:
            if auto_only:
                channels = c.execute("SELECT channel_id FROM kok_channels WHERE enabled=TRUE AND auto_publish=TRUE").fetchall()
            else:
                channels = c.execute("SELECT channel_id FROM kok_channels WHERE enabled=TRUE").fetchall()
        sent = failed = 0
        for item in channels:
            try:
                bot.send_message(item["channel_id"], message, parse_mode="HTML")
                sent += 1
            except Exception:
                failed += 1
        return sent, failed

    def send_to_international_channel(message):
        if bot is None:
            return False
        try:
            with connect() as c:
                row = c.execute("SELECT value FROM kok_settings WHERE key='international_channel_id'").fetchone()
            channel_id = str(row["value"]).strip() if row else ""
            if not channel_id:
                return False
            if not channel_id.lstrip("-").isdigit():
                channel_id = "@" + channel_id.strip().lstrip("@")
            bot.send_message(channel_id, message, parse_mode="HTML", disable_web_page_preview=True)
            return True
        except Exception:
            app.logger.exception("International channel publication failed")
            return False

    font_cache = {}

    @app.get("/assets/parastoo-print-wol.ttf")
    @app.get("/assets/shafigh-mazar.ttf")  # Backward-compatible asset URL
    def admin_font():
        data = font_cache.get("data")
        if data is None:
            font_url = "https://fontfarsi.com/api/fonts/296/download"
            try:
                req = URLRequest(font_url, headers={"User-Agent": "KingOfKings-Admin/1.0"})
                with urlopen(req, timeout=15) as response:
                    data = response.read(2 * 1024 * 1024 + 1)
            except Exception:
                abort(503, "دریافت فونت موقتاً ناموفق بود.")
            if len(data) > 2 * 1024 * 1024 or len(data) < 20000 or not data.startswith(bytes.fromhex("00010000")):
                abort(502, "فایل فونت دریافتی معتبر نیست.")
            font_cache["data"] = data
        return Response(data, mimetype="font/ttf", headers={
            "Cache-Control": "public, max-age=3600",
            "X-Content-Type-Options": "nosniff",
        })

    @app.get("/health")
    def health():
        return {"status": "ok", "service": "medieval-admin"}

    def gateway_request(method, payload):
        gateway_token = (os.getenv("TELEGRAM_GATEWAY_TOKEN") or "").strip()
        if not gateway_token:
            raise RuntimeError("TELEGRAM_GATEWAY_TOKEN تنظیم نشده است.")
        data = json.dumps(payload).encode("utf-8")
        req = URLRequest(
            "https://gatewayapi.telegram.org/" + method,
            data=data,
            headers={
                "Authorization": "Bearer " + gateway_token,
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            method="POST",
        )
        try:
            with urlopen(req, timeout=15) as response:
                result = json.loads(response.read(65536).decode("utf-8"))
        except Exception as exc:
            app.logger.warning("Telegram Gateway request failed: %s", type(exc).__name__)
            raise RuntimeError("ارتباط با سرویس تأیید تلگرام برقرار نشد.") from exc
        if not isinstance(result, dict) or not result.get("ok"):
            error_code = str((result or {}).get("error", "GATEWAY_ERROR"))[:100]
            app.logger.warning("Telegram Gateway rejected %s: %s", method, error_code)
            raise RuntimeError("تلگرام درخواست تأیید را نپذیرفت. تنظیمات Gateway را بررسی کنید.")
        return result.get("result") or {}

    @app.route("/login", methods=["GET", "POST"])
    def login():
        error = ""
        # Keep the verified destination in PostgreSQL so it survives deploys and
        # does not need a dedicated Railway variable on every release.
        phone = ""
        try:
            with connect() as c:
                row = c.execute("SELECT value FROM kok_settings WHERE key='admin_gateway_phone'").fetchone()
            phone = str(row["value"]).strip() if row and row.get("value") else ""
        except Exception:
            app.logger.exception("Could not read the saved Telegram Gateway destination")
        if not phone:
            # Backward-compatible one-time import from an existing deployment
            # variable. The legacy ADMIN_PHONE_NUMBER name is optional.
            for env_name in (
                "ADMIN_PHONE_NUMBER", "TELEGRAM_GATEWAY_PHONE_NUMBER",
                "TELEGRAM_PHONE_NUMBER", "OWNER_PHONE_NUMBER",
                "OWNER_PHONE", "ADMIN_PHONE", "PHONE_NUMBER",
            ):
                candidate = (os.getenv(env_name) or "").strip()
                if candidate.startswith("+") and candidate[1:].isdigit():
                    phone = candidate
                    try:
                        with connect() as c:
                            c.execute(
                                "INSERT INTO kok_settings(key,value) VALUES('admin_gateway_phone',%s) "
                                "ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",
                                (phone,),
                            )
                    except Exception:
                        app.logger.exception("Could not persist imported Telegram Gateway destination")
                    break
        if not phone:
            # Migrate the phone saved by the previous JavaScript admin panel.
            # That panel stored it encrypted in game_web_admin_gateway_auth.
            try:
                with connect() as c:
                    legacy = c.execute(
                        "SELECT phone_ciphertext,phone_iv,phone_tag "
                        "FROM game_web_admin_gateway_auth WHERE telegram_id=%s",
                        (s.owner_id,),
                    ).fetchone()
                if legacy and legacy.get("phone_ciphertext") and legacy.get("phone_iv") and legacy.get("phone_tag"):
                    encrypted = base64.b64decode(str(legacy["phone_ciphertext"]), validate=True)
                    iv = base64.b64decode(str(legacy["phone_iv"]), validate=True)
                    tag = base64.b64decode(str(legacy["phone_tag"]), validate=True)
                    # Previous code used WEB_ADMIN_SESSION_SECRET, falling back
                    # to BOT_TOKEN only if the former was absent.
                    secrets_to_try = [s.session_secret]
                    old_bot_token = (os.getenv("BOT_TOKEN") or "").strip()
                    if old_bot_token and old_bot_token != s.session_secret:
                        secrets_to_try.append(old_bot_token)
                    for old_secret in secrets_to_try:
                        try:
                            key = hashlib.sha256(
                                (old_secret + ":shah-gateway-phone:v1").encode("utf-8")
                            ).digest()
                            candidate = AESGCM(key).decrypt(iv, encrypted + tag, None).decode("utf-8").strip()
                            if candidate.startswith("+") and candidate[1:].isdigit():
                                phone = candidate
                                break
                        except Exception:
                            continue
                    if phone:
                        with connect() as c:
                            c.execute(
                                "INSERT INTO kok_settings(key,value) VALUES('admin_gateway_phone',%s) "
                                "ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",
                                (phone,),
                            )
                        app.logger.info("Migrated saved Telegram Gateway phone from legacy admin auth storage")
            except Exception:
                # The legacy table may not exist on installations that never
                # used the former panel; continue with the normal login flow.
                app.logger.info("No usable legacy Telegram Gateway phone was found")
        if request.method == "POST":
            verify_csrf()
            action = request.form.get("action", "verify").strip()
            if not phone or not phone.startswith("+") or not phone[1:].isdigit():
                error = "شماره مقصد تأیید تلگرام در تنظیمات ذخیره‌شده پیدا نشد. تنظیم قبلی شماره باید در دسترس باشد."
            elif action == "send":
                try:
                    sent_at = int(session.get("gateway_sent_at", 0) or 0)
                    now = int(datetime.now(timezone.utc).timestamp())
                    if now - sent_at < 30:
                        raise RuntimeError("برای دریافت کد جدید، ۳۰ ثانیه صبر کنید.")
                    result = gateway_request("sendVerificationMessage", {
                        "phone_number": phone,
                        "code_length": 6,
                        "ttl": 300,
                        "payload": "king-of-kings-admin",
                    })
                    request_id = str(result.get("request_id") or "")
                    if not request_id:
                        raise RuntimeError("تلگرام شناسه درخواست معتبر برنگرداند.")
                    session["gateway_request_id"] = request_id
                    session["gateway_sent_at"] = now
                    session["gateway_phone"] = phone
                    error = ""
                except RuntimeError as exc:
                    error = str(exc)
            elif action == "verify":
                request_id = str(session.get("gateway_request_id") or "")
                code = request.form.get("code", "").strip()
                if not request_id:
                    error = "ابتدا کد تأیید تلگرام را دریافت کنید."
                elif not code.isdigit() or not 4 <= len(code) <= 8:
                    error = "کد تأیید واردشده معتبر نیست."
                else:
                    try:
                        result = gateway_request("checkVerificationStatus", {
                            "request_id": request_id,
                            "code": code,
                        })
                        status = str((result.get("verification_status") or {}).get("status") or "")
                        if status == "code_valid":
                            session.clear()
                            session["owner"] = True
                            session.permanent = True
                            csrf_token()
                            return redirect("/")
                        if status == "code_max_attempts_exceeded":
                            session.pop("gateway_request_id", None)
                            error = "تعداد تلاش‌ها بیش از حد مجاز است؛ دوباره کد بگیرید."
                        elif status == "expired":
                            session.pop("gateway_request_id", None)
                            error = "کد تأیید منقضی شده است؛ دوباره کد بگیرید."
                        else:
                            error = "کد تأیید تلگرام اشتباه است."
                    except RuntimeError as exc:
                        error = str(exc)
            else:
                error = "درخواست نامعتبر است."
        return render_template_string(
            LOGIN,
            error=error,
            csrf=csrf_token(),
            code_sent=bool(session.get("gateway_request_id")),
            phone_hint=(phone[:4] + "••••" + phone[-3:]) if len(phone) > 8 else "",
        )

    @app.get("/logout")
    def logout():
        session.clear()
        return redirect("/login")

    @app.get("/")
    @owner
    def dashboard():
        tab = request.args.get("tab", "overview")
        notice = request.args.get("notice", "")
        with connect() as c:
            stats = c.execute("""SELECT
                (SELECT count(*) FROM kok_players) players,
                (SELECT count(*) FROM kok_offers WHERE status='open') offers,
                (SELECT count(*) FROM kok_battles) battles,
                (SELECT count(*) FROM kok_relations WHERE status='pending') diplomacy,
                (SELECT count(*) FROM kok_applications WHERE status='pending') applications,
                (SELECT count(*) FROM kok_relations WHERE kind='war' AND status='active') wars""").fetchone()
            players = c.execute("SELECT id,telegram_id,username,display_name,realm,population,public_morale,created_at FROM kok_players ORDER BY id DESC LIMIT 150").fetchall()
            applications = c.execute("SELECT id,telegram_id,username,display_name,realm_name,created_at FROM kok_applications WHERE status='pending' ORDER BY created_at").fetchall()
            settings = c.execute("SELECT key,value FROM kok_settings ORDER BY key LIMIT 150").fetchall()
            logs = c.execute("SELECT action,detail,created_at FROM kok_audit ORDER BY id DESC LIMIT 50").fetchall()
            channels = c.execute("SELECT id,channel_id,title,invite_url,enabled,force_join,auto_publish FROM kok_channels ORDER BY id DESC").fetchall()
            economy = c.execute("SELECT key,COALESCE(sum(amount),0) total FROM kok_resources GROUP BY key").fetchall()
            relations = c.execute("""SELECT r.id,r.kind,r.status,a.realm from_realm,b.realm to_realm
                FROM kok_relations r JOIN kok_players a ON a.id=r.from_player JOIN kok_players b ON b.id=r.to_player
                ORDER BY r.created_at DESC LIMIT 100""").fetchall()
            offers = c.execute("""SELECT o.id,o.resource,o.quantity,o.price,o.status,o.created_at,p.realm seller_realm
                FROM kok_offers o JOIN kok_players p ON p.id=o.seller_id ORDER BY o.created_at DESC LIMIT 150""").fetchall()
            trade_offers = c.execute("""SELECT t.id,t.give_resource,t.give_quantity,t.want_resource,t.want_quantity,t.status,t.created_at,
                a.realm proposer_realm,b.realm target_realm
                FROM kok_trade_offers t JOIN kok_players a ON a.id=t.proposer_id JOIN kok_players b ON b.id=t.target_id
                ORDER BY t.created_at DESC LIMIT 150""").fetchall()
        token = html.escape(csrf_token())
        if tab == "players":
            rows = "".join(f"<tr><td>{p['telegram_id']}</td><td>{html.escape(str(p['display_name']))}</td><td>{html.escape(str(p['realm']))}</td><td>{p['population']:,}</td><td><span class='badge {'good' if p['public_morale']>=60 else 'warn' if p['public_morale']>=40 else 'bad'}'>{p['public_morale']}٪</span><div class='bar'><span style='width:{p['public_morale']}%'></span></div></td><td>@{html.escape(str(p['username'] or '—'))}</td><td><a href='/player/{p['id']}'>مدیریت کامل ←</a></td></tr>" for p in players)
            body = "<div class='card'><h3>فهرست بازیکنان و قلمروها</h3><div class='table-wrap'><table><thead><tr><th>شناسه تلگرام</th><th>فرمانروا</th><th>قلمرو</th><th>جمعیت</th><th>رضایت عمومی</th><th>نام کاربری</th><th>عملیات</th></tr></thead><tbody>" + (rows or "<tr><td colspan='7' class='empty'>هنوز بازیکنی ثبت نشده است.</td></tr>") + "</tbody></table></div></div>"
            title = "مدیریت بازیکنان"
        elif tab == "applications":
            rows = "".join(f"""<tr><td>{x['id']}</td><td>{html.escape(x['display_name'])}</td><td>{html.escape(x['realm_name'])}</td><td>{x['telegram_id']}</td><td>{x['created_at']:%Y-%m-%d %H:%M}</td><td><form method='post' action='/application/{x['id']}/decision' class='form-row'><input type='hidden' name='csrf' value='{token}'><button name='decision' value='approved' class='success'>تأیید</button><button name='decision' value='rejected' class='danger'>رد درخواست</button></form></td></tr>""" for x in applications)
            body = "<div class='card'><h3>درخواست‌های در انتظار بررسی</h3><div class='table-wrap'><table><tr><th>شماره</th><th>فرمانروا</th><th>قلمرو درخواستی</th><th>شناسه تلگرام</th><th>زمان</th><th>تصمیم</th></tr>" + (rows or "<tr><td colspan='6' class='empty'>درخواستی در صف نیست.</td></tr>") + "</table></div></div>"
            title = "درخواست‌های فرمانروایی"
        elif tab == "economy":
            priority = ["money","gold_coin","food","iron","wood","meat","gold","silver","coal","stones","copper","salt","lead","marble","gems","clothes","tools","jewelry"]
            em = {"money":"🥈","gold_coin":"🪙","food":"🌾","wood":"🪵","meat":"🥩","iron":"⛓️","gold":"🟡","silver":"⚪","stones":"🪨","coal":"⚫","copper":"🟠","salt":"🧂","lead":"⬛","marble":"🏛️","gems":"💎","clothes":"🧵","jewelry":"💍","tools":"🔨"}
            by_key = {x["key"]:int(x["total"]) for x in economy}
            cards = "".join(f"<article class='card resource-card'><div class='resource-head'><span class='resource-name'><span class='resource-emoji'>{em.get(k,'📦')}</span><span>{html.escape(resource_label(k))}</span></span><span class='resource-unit'>{html.escape(resource_unit(k))}</span></div><div class='resource-meta'><span class='resource-importance'>اهمیت <b>{resource_importance(k)}٪</b></span></div><div class='resource-value'>{by_key.get(k,0):,}</div></article>" for k in priority if k in by_key)
            body = "<div class='resource-grid'>" + cards + "</div><div class='card economy-note'><h3>ارزش پولی</h3><p>نرخ پایه بازی: <b>۱ سکه طلا = ۱۰ سکه نقره</b>. سکه نقره ارز رایج هزینه‌ها و سکه طلا ارز ارزشمندتر با درآمد کمتر است.</p></div>"
            title = "اقتصاد و دارایی‌های کل"
        elif tab == "market":
            rows = "".join(f"<tr><td>#{x['id']}</td><td>{html.escape(x['seller_realm'])}</td><td>{html.escape(resource_label(x['resource']))}</td><td>{x['quantity']:,} {html.escape(resource_unit(x['resource']))}</td><td>{x['price']:,} سکه نقره</td><td>{html.escape(x['status'])}</td><td>{('<form method=post action=/offer/'+str(x['id'])+'/close><input type=hidden name=csrf value='+token+'><button class=danger>بستن پیشنهاد</button></form>') if x['status']=='open' else '—'}</td></tr>" for x in offers)
            trade_status = {"pending":"در انتظار پاسخ","accepted":"انجام‌شده","rejected":"ردشده","cancelled":"لغوشده","expired":"منقضی"}
            barter_rows = "".join(f"<tr><td>#{x['id']}</td><td>{html.escape(x['proposer_realm'])}</td><td>{html.escape(x['target_realm'])}</td><td>{html.escape(resource_label(x['give_resource']))} ×{x['give_quantity']:,}</td><td>{html.escape(resource_label(x['want_resource']))} ×{x['want_quantity']:,}</td><td>{html.escape(trade_status.get(x['status'],x['status']))}</td><td>{x['created_at']:%Y-%m-%d %H:%M}</td></tr>" for x in trade_offers)
            body = "<div class='card'><h3>🤝 مبادلات مستقیم کالا میان قلمروها</h3><div class='table-wrap'><table><tr><th>شناسه</th><th>قلمرو پیشنهاددهنده</th><th>قلمرو مقصد</th><th>کالای ارائه‌شده</th><th>کالای درخواستی</th><th>وضعیت</th><th>زمان</th></tr>" + (barter_rows or "<tr><td colspan='7'>مبادله‌ای ثبت نشده است.</td></tr>") + "</table></div></div><div class='card'><h3>پیشنهادهای قدیمی بازار</h3><div class='table-wrap'><table><tr><th>شناسه</th><th>قلمرو فروشنده</th><th>کالا</th><th>مقدار</th><th>قیمت</th><th>وضعیت</th><th>عملیات</th></tr>" + (rows or "<tr><td colspan='7'>پیشنهاد تجاری ثبت نشده است.</td></tr>") + "</table></div></div>"
            title = "بازار و قراردادها"
        elif tab == "diplomacy":
            kind_labels = {"war": "جنگ", "alliance": "پیمان"}
            status_labels = {"active": "فعال", "ended": "پایان‌یافته", "pending": "در انتظار"}
            rows = "".join(f"<tr><td>{html.escape(x['from_realm'])}</td><td>{html.escape(x['to_realm'])}</td><td><span class='relation-kind-pill'>{html.escape(kind_labels.get(x['kind'], str(x['kind'])))}</span></td><td><span class='relation-status-pill {'active' if x['status']=='active' else 'ended'}'>{html.escape(status_labels.get(x['status'], str(x['status'])))}</span></td><td>{('<form method=post action=/relation/'+str(x['id'])+'/end><input type=hidden name=csrf value='+token+'><button class=danger>پایان رابطه</button></form>') if x['status']=='active' else '—'}</td></tr>" for x in relations)
            player_options = "".join(f"<option value='{p['id']}'>{html.escape(p['realm'])} — {html.escape(p['display_name'])}</option>" for p in players)
            create_form = f"""<div class='card diplomacy-create-card'><div class='diplomacy-heading'><div><span class='diplomacy-kicker'>روابط میان قلمروها</span><h3>ثبت رابطه دیپلماتیک</h3><p>قلمروهای موردنظر و نوع رابطه را انتخاب کنید.</p></div><span class='diplomacy-heading-icon'>🤝</span></div><form method='post' action='/relation/create' class='diplomacy-form'><input type='hidden' name='csrf' value='{token}'><label class='diplomacy-field'><span>قلمرو مبدأ</span><select name='from_player' required><option value='' disabled selected>انتخاب قلمرو مبدأ</option>{player_options}</select></label><label class='diplomacy-field'><span>قلمرو مقصد</span><select name='to_player' required><option value='' disabled selected>انتخاب قلمرو مقصد</option>{player_options}</select></label><label class='diplomacy-field'><span>نوع رابطه</span><select name='kind' required><option value='war'>⚔️ اعلام جنگ</option><option value='alliance'>🤝 پیمان</option></select></label><div class='diplomacy-submit-wrap'><button class='primary diplomacy-submit' type='submit'>ثبت رابطه <span>←</span></button></div></form></div>"""
            body = create_form + "<div class='card diplomacy-list-card'><div class='section-title'><h3>روابط و جنگ‌های قلمروها</h3><span class='badge'>" + str(len(relations)) + " رابطه</span></div><div class='table-wrap'><table><tr><th>قلمرو مبدأ</th><th>قلمرو مقصد</th><th>نوع</th><th>وضعیت</th><th>عملیات</th></tr>" + (rows or "<tr><td colspan='5'>رابطه‌ای ثبت نشده است.</td></tr>") + "</table></div></div>"
            title = "مدیریت دیپلماسی"
        elif tab == "broadcast":
            body = f"""<div class='card'><h3>ارسال پیام به همه فرمانروایان</h3><form method='post' action='/broadcast'><input type='hidden' name='csrf' value='{token}'><textarea name='message' maxlength='3900' placeholder='متن پیام همگانی...' required></textarea><button class='primary'>ارسال پیام به بازیکنان</button></form><p class='muted'>پیام برای تمام بازیکنان ثبت‌شده در ربات ارسال می‌شود.</p></div>"""
            title = "پیام همگانی"
        elif tab == "updates":
            current = next((x["value"] for x in settings if x["key"]=="update_announcement"), "")
            body = f"""<div class='card'><h3>اطلاعیه نسخه و تغییرات بازی</h3><form method='post' action='/release'><input type='hidden' name='csrf' value='{token}'><textarea name='message' maxlength='3900' placeholder='متن ساده و قابل‌فهم برای بازیکنان...' required>{html.escape(current)}</textarea><button class='success'>💾 ذخیره متن اطلاعیه</button></form><p class='muted'>ذخیره این متن فقط آن را برای انتشار احتمالی آماده می‌کند و هیچ پیامی برای بازیکنان یا کانال ارسال نمی‌شود.</p><form method='post' action='/release/publish' onsubmit="return confirm('اطلاعیه ذخیره‌شده فقط در کانال عمومی بازی منتشر شود؟')"><input type='hidden' name='csrf' value='{token}'><button class='primary'>📢 انتشار اطلاعیه در کانال عمومی</button></form><p class='muted'>اعلان خودکار انتشار نسخه فقط برای مدیر اصلی ارسال می‌شود. انتشار برای بازیکنان کاملاً دستی و با تأیید شماست.</p></div>"""
            title = "اطلاعیه به‌روزرسانی"
        elif tab == "channels":
            rows = "".join(f"<tr><td>{html.escape(x['title'])}</td><td>{html.escape(x['channel_id'])}</td><td>{'فعال' if x['enabled'] else 'خاموش'}</td><td>{'بله' if x['force_join'] else 'خیر'}</td><td>{'بله' if x['auto_publish'] else 'خیر'}</td><td><form method='post' action='/channel/{x['id']}/delete'><input type='hidden' name='csrf' value='{token}'><button class='danger'>حذف</button></form></td></tr>" for x in channels)
            body = f"""<div class='card channel-card'><div class='channel-heading'><div><span class='channel-kicker'>تنظیمات ارتباطی</span><h3>افزودن کانال</h3><p>مشخصات کانال و نحوه استفاده از آن در بازی را تعیین کنید.</p></div><span class='channel-heading-icon'>📡</span></div><form method='post' action='/channel/add' class='channel-form'><input type='hidden' name='csrf' value='{token}'><div class='channel-fields'><label class='channel-field'><span>شناسه کانال</span><input name='channel_id' placeholder='@channel یا شناسه عددی' autocomplete='off' required><small>نام کاربری عمومی یا شناسه عددی کانال</small></label><label class='channel-field'><span>عنوان نمایشی</span><input name='title' placeholder='مثلاً کانال رسمی شاه شاهان' maxlength='100' required><small>عنوانی که در پنل نمایش داده می‌شود</small></label><label class='channel-field channel-field-wide'><span>لینک عضویت (اختیاری)</span><input name='invite_url' type='url' placeholder='https://t.me/...' autocomplete='url'><small>برای کانال خصوصی، در صورت فعال بودن عضویت اجباری، ضروری است</small></label></div><div class='channel-options-title'>قابلیت‌های کانال</div><div class='channel-options'><label class='channel-option'><input type='checkbox' name='enabled' checked><span class='channel-option-icon'>🟢</span><span class='channel-option-copy'><b>کانال فعال</b><small>کانال در سامانه فعال باشد</small></span><span class='channel-check' aria-hidden='true'>✓</span></label><label class='channel-option'><input type='checkbox' name='force_join'><span class='channel-option-icon'>🔒</span><span class='channel-option-copy'><b>عضویت اجباری</b><small>بازیکنان پیش از ورود عضو شوند</small></span><span class='channel-check' aria-hidden='true'>✓</span></label><label class='channel-option'><input type='checkbox' name='auto_publish' checked><span class='channel-option-icon'>📣</span><span class='channel-option-copy'><b>انتشار اطلاعیه</b><small>اطلاعیه‌ها در این کانال منتشر شوند</small></span><span class='channel-check' aria-hidden='true'>✓</span></label></div><div class='channel-form-actions'><span class='channel-form-hint'>تنظیمات پس از ثبت ذخیره می‌شوند.</span><button class='primary channel-submit' type='submit'><span>＋</span> ثبت کانال</button></div></form></div><div class='card channel-list-card'><div class='section-title'><h3>کانال‌های ثبت‌شده</h3><span class='badge'>{len(channels)} کانال</span></div><div class='table-wrap'><table><tr><th>عنوان</th><th>شناسه</th><th>وضعیت</th><th>عضویت اجباری</th><th>انتشار خودکار</th><th>عملیات</th></tr>{rows or '<tr><td colspan=6>کانالی ثبت نشده است.</td></tr>'}</table></div></div>"""
            title = "مدیریت کانال‌ها"
        elif tab == "settings":
            rows = "".join(f"<tr><td>{html.escape(x['key'])}</td><td>{html.escape(x['value'])}</td></tr>" for x in settings)
            international_channel = next((x["value"] for x in settings if x["key"] == "international_channel_id"), "")
            body = f"""<div class='card'><h3>🌍 کانال بین‌المللی بازی</h3><p class='muted'>تمام خبرهای عمومی بازی، اعلام جنگ و صلح و اطلاعیه‌های مبادلات اقتصادی در همین یک کانال منتشر می‌شوند. این تنظیم مستقل از کانال‌های عضویت اجباری است.</p><form method='post' action='/international-channel' class='form-row'><input type='hidden' name='csrf' value='{token}'><input name='channel_id' maxlength='120' value='{html.escape(international_channel, quote=True)}' placeholder='@channel یا شناسه عددی کانال' required><button class='primary'>ذخیره کانال بین‌المللی</button></form><p class='muted'>ربات باید در کانال عضو و مدیر دارای مجوز ارسال پیام باشد.</p></div><div class='card'><h3>ثبت یا به‌روزرسانی تنظیم بازی</h3><form method='post' action='/setting' class='form-row'><input type='hidden' name='csrf' value='{token}'><input name='key' maxlength='80' placeholder='کلید تنظیم' required><input name='value' maxlength='500' placeholder='مقدار' required><button>ذخیره تنظیم</button></form></div><div class='card'><h3>تنظیمات ذخیره‌شده</h3><div class='table-wrap'><table><tr><th>کلید</th><th>مقدار</th></tr>{rows or '<tr><td colspan=2>تنظیمی ثبت نشده است.</td></tr>'}</table></div></div>"""
            title = "تنظیمات بازی"
        elif tab == "backup":
            directory = backup_directory()
            backups = list_backups(directory)
            rows = "".join(
                f"<tr><td>{html.escape(x['name'])}</td><td>{x['modified']:%Y-%m-%d %H:%M} UTC</td><td>{x['size']:,} بایت</td><td><a href='/backup/download/{__import__('urllib.parse',fromlist=['quote']).quote(x['name'])}'>دریافت فایل</a></td></tr>"
                for x in backups
            )
            interval = max(1, int(float(os.getenv("BACKUP_INTERVAL_HOURS", "6") or 6)))
            enabled = os.getenv("BACKUP_ENABLED", "true").lower() != "false"
            passphrase_ready = bool(os.getenv("BACKUP_PASSPHRASE"))
            body = f"""
            <div class='grid'>
              <div class='card'><div class='metric'><span class='muted'>نسخه‌های ذخیره‌شده</span><span class='metric-icon'>💾</span></div><div class='num'>{len(backups)}</div></div>
              <div class='card'><div class='metric'><span class='muted'>فاصله زمان‌بندی</span><span class='metric-icon'>⏱️</span></div><div class='num'>{interval} ساعت</div></div>
              <div class='card'><div class='metric'><span class='muted'>رمزگذاری فایل</span><span class='metric-icon'>🔐</span></div><div class='num' style='font-size:20px'>{'فعال' if passphrase_ready else 'غیرفعال'}</div></div>
            </div>
            <div class='card'>
              <div class='section-title'><h3>💾 مرکز پشتیبان‌گیری شاه شاهان</h3><span class='badge {'good' if enabled else 'warn'}'>{'زمان‌بندی مجاز' if enabled else 'زمان‌بندی خاموش'}</span></div>
              <p class='muted'>از اطلاعات بازی و پنل نسخه پشتیبان تهیه کنید. فایل شامل تمام جدول‌های کاربری schema دیتابیس، شامل اطلاعات بازی، تنظیمات، کانال‌ها، گزارش‌ها و داده‌های مدیریتی است.</p>
              <div class='form-row'>
                <form method='post' action='/backup/create' class='form-row'><input type='hidden' name='csrf' value='{token}'><select name='format'><option value='json'>📄 JSON استاندارد</option><option value='json.gz' selected>📦 JSON فشرده</option><option value='sql'>🧾 SQL استاندارد</option><option value='sql.gz'>🗜️ SQL فشرده</option></select><button class='primary'>📥 تهیه و دریافت بکاپ</button></form>
              </div>
              <p class='muted'>مسیر ذخیره محلی: <b dir='ltr'>{html.escape(str(directory))}</b> · حداکثر نسخه‌ها: {max(1, int(os.getenv('BACKUP_KEEP','8') or 8))}</p>
              <p class='muted'>{'🔐 فایل‌ها با رمز عبور BACKUP_PASSPHRASE رمزگذاری می‌شوند.' if passphrase_ready else '⚠️ BACKUP_PASSPHRASE تنظیم نشده؛ فایل دانلودی رمزگذاری نخواهد شد.'}</p>
              <p class='muted'>برای ماندگاری نسخه‌ها در Railway، مسیر BACKUP_DIR را روی Volume دائمی تنظیم کنید.</p>
            </div>
            <div class='card'>
              <div class='section-title'><h3>♻️ بازیابی نسخه پشتیبان</h3></div>
              <p class='muted'>بازیابی مستقیم از فایل‌های JSON (خام یا فشرده و رمزگذاری‌شده) انجام می‌شود؛ فایل‌های SQL را با psql روی دیتابیس هم‌نسخه اجرا کنید. بازیابی اطلاعات فعلی را جایگزین می‌کند. قبل از بازیابی، یک نسخه ایمنی در مسیر ذخیره محلی ثبت می‌شود؛ اگر ذخیره نسخه ایمنی ممکن نباشد، بازیابی انجام نمی‌شود.</p>
              <form method='post' action='/backup/restore' enctype='multipart/form-data' class='form-row' onsubmit="return confirm('تمام اطلاعات فعلی با اطلاعات فایل جایگزین می‌شود. ادامه می‌دهید؟')">
                <input type='hidden' name='csrf' value='{token}'>
                <input type='file' name='backup_file' accept='.json,.gz,.enc' required>
                <label style='display:flex;align-items:center;gap:8px'><input type='checkbox' name='confirm_restore' required> جایگزینی کامل اطلاعات را تأیید می‌کنم</label>
                <button class='danger' type='submit'>♻️ بازیابی بکاپ</button>
              </form>
            </div>
            <div class='card'><div class='section-title'><h3>📚 نسخه‌های موجود</h3><span class='badge'>{len(backups)} فایل</span></div><div class='table-wrap'><table><tr><th>نام فایل</th><th>زمان ایجاد</th><th>حجم</th><th>دریافت</th></tr>{rows or "<tr><td colspan='4'>هنوز نسخه‌ای در مسیر محلی ذخیره نشده است.</td></tr>"}</table></div></div>
            """
            title = "پشتیبان‌گیری و بازیابی"
        elif tab == "reports":
            rows = "".join(f"<tr><td>{html.escape(x['action'])}</td><td>{html.escape(str(x['detail']))}</td><td>{x['created_at']:%Y-%m-%d %H:%M}</td></tr>" for x in logs)
            body = "<div class='grid'>" + "".join(f"<div class='card'><div class='muted'>{label}</div><div class='num'>{stats[key]}</div></div>" for key,label in [("players","فرمانروایان"),("offers","پیشنهادهای فعال بازار"),("battles","نبردهای ثبت‌شده"),("diplomacy","درخواست‌های دیپلماتیک"),("applications","درخواست‌های فرمانروایی"),("wars","جنگ‌های فعال")]) + "</div><div class='card'><h3>گزارش اقدامات مدیریتی</h3><div class='table-wrap'><table><tr><th>عملیات</th><th>جزئیات</th><th>زمان</th></tr>" + (rows or "<tr><td colspan='3'>هنوز عملیاتی ثبت نشده است.</td></tr>") + "</table></div></div>"
            title = "گزارش‌ها و رویدادها"
        else:
            body = "<div class='grid'>" + "".join(f"<div class='card'><div class='metric'><span class='muted'>{label}</span><span class='metric-icon'>{icon}</span></div><div class='num'>{stats[key]}</div></div>" for key,label,icon in [("players","فرمانروایان","👑"),("offers","پیشنهادهای فعال بازار","💱"),("battles","نبردهای ثبت‌شده","⚔️"),("diplomacy","روابط در انتظار","🤝"),("applications","درخواست‌های جدید","📜"),("wars","جنگ‌های فعال","🔥")]) + "</div><div class='card'><div class='section-title'><h3>آخرین قلمروهای ثبت‌شده</h3><a href='/?tab=players'>مشاهده همه ←</a></div><div class='table-wrap'><table><tr><th>فرمانروا</th><th>قلمرو</th><th>شناسه تلگرام</th><th>رضایت</th></tr>" + "".join(f"<tr><td>{html.escape(str(p['display_name']))}</td><td>{html.escape(str(p['realm']))}</td><td>{p['telegram_id']}</td><td><span class='badge {'good' if p['public_morale']>=60 else 'warn' if p['public_morale']>=40 else 'bad'}'>{p['public_morale']}٪</span></td></tr>" for p in players[:8]) + "</table></div></div>"
            title = "نمای کلی فرماندهی"
            chart_keys = [("players","فرمانروایان"),("offers","پیشنهادهای فعال بازار"),("battles","نبردهای ثبت‌شده"),("applications","درخواست‌های فرمانروایی"),("diplomacy","روابط در انتظار"),("wars","جنگ‌های فعال")]
            chart_max = max([int(stats[k]) for k,_ in chart_keys] or [1]) or 1
            chart_rows = "".join(f"<div class='chart-row'><span>{label}</span><div class='chart-track'><div class='chart-fill' style='width:{max(2, int(stats[key]) * 100 // chart_max)}%'></div></div><b class='chart-value'>{int(stats[key]):,}</b></div>" for key,label in chart_keys)
            body += f"<section class='chart-grid'><div class='chart-card'><h3>مقایسه شاخص‌های فعلی سامانه</h3><div class='chart-sub'>نمای لحظه‌ای بر اساس داده‌های ثبت‌شده در پایگاه داده</div>{chart_rows}</div><div class='chart-card'><h3>وضعیت فرماندهی</h3><div class='chart-sub'>خلاصه شاخص‌های اصلی در همین لحظه</div><div class='chart-note'>تعداد فرمانروایان ثبت‌شده<strong>{int(stats['players']):,}</strong></div><div class='chart-note-grid'><div class='chart-note'>درخواست‌های در انتظار<strong>{int(stats['applications']):,}</strong></div><div class='chart-note'>جنگ‌های فعال<strong>{int(stats['wars']):,}</strong></div></div></div></section>"
        return render_template_string(SHELL, title=title, body=body, notice=notice)

    @app.get("/player/<int:player_id>")
    @owner
    def player_detail(player_id):
        with connect() as c:
            p = c.execute("SELECT id,telegram_id,username,display_name,realm,population,public_morale,created_at FROM kok_players WHERE id=%s", (player_id,)).fetchone()
            if not p:
                abort(404)
            resources = c.execute("SELECT key,amount FROM kok_resources WHERE player_id=%s", (player_id,)).fetchall()
            units = c.execute("SELECT key,amount FROM kok_units WHERE player_id=%s ORDER BY key", (player_id,)).fetchall()
            equipment = c.execute("SELECT key,amount FROM kok_equipment WHERE player_id=%s ORDER BY key", (player_id,)).fetchall()
            buildings = c.execute("SELECT key,level FROM kok_buildings WHERE player_id=%s ORDER BY key", (player_id,)).fetchall()
        resources = sorted(resources, key=lambda x: resource_sort_key(x["key"]))
        units = sorted(units, key=lambda x: unit_sort_key(x["key"]))
        equipment = sorted(equipment, key=lambda x: equipment_sort_key(x["key"]))
        token = html.escape(csrf_token())
        resource_options = "".join(f"<option value='{html.escape(k)}'>{html.escape(resource_label(k))} ({html.escape(resource_unit(k))})</option>" for k in sorted(RESOURCES,key=resource_sort_key))
        unit_options = "".join(f"<option value='{html.escape(k)}'>{html.escape(unit_label(k))} ({html.escape(unit_count_unit(k))})</option>" for k in UNITS)
        equipment_options = "".join(f"<option value='{html.escape(k)}'>{EQUIPMENT_EMOJI.get(k,'📦')} {html.escape(EQUIPMENT_LABELS[k])}</option>" for k in EQUIPMENT_RECIPES)
        building_options = "".join(f"<option value='{html.escape(k)}'>{html.escape(building_label(k))}</option>" for k in BUILDINGS)
        def adjustment_form(kind, label, options):
            return f"""<form method='post' action='/player/{player_id}/adjust' class='form-row'><input type='hidden' name='csrf' value='{token}'><input type='hidden' name='kind' value='{kind}'><select name='key'>{options}</select><select name='mode'><option value='add'>افزایش</option><option value='set'>تعیین مقدار</option><option value='subtract'>کاهش</option></select><input name='amount' type='number' min='0' max='1000000000' placeholder='مقدار' required><button class='success'>اعمال تغییر</button></form>"""
        body = f"""<div class='card'><h3>اطلاعات فرمانروا</h3><p>شناسه تلگرام: <b>{p['telegram_id']}</b> | نام کاربری: @{html.escape(str(p['username'] or 'ندارد'))}</p><form method='post' action='/player/{player_id}/profile' class='form-row'><input type='hidden' name='csrf' value='{token}'><input name='display_name' maxlength='80' value='{html.escape(p['display_name'], quote=True)}' required><input name='realm' maxlength='100' value='{html.escape(p['realm'], quote=True)}' required><input name='population' type='number' min='0' max='100000000000' value='{p['population']}' required><input name='public_morale' type='number' min='0' max='100' value='{p['public_morale']}' required><button>ذخیره مشخصات و وضعیت مردم</button></form></div>
        <div class='card'><h3>افزایش، کاهش یا تعیین منابع</h3>{adjustment_form('resource','منابع',resource_options)}</div>
        <div class='card'><h3>مدیریت نیروهای نظامی</h3>{adjustment_form('unit','نیروها',unit_options)}</div>
        <div class='card'><h3>مدیریت تجهیزات سپاه</h3>{adjustment_form('equipment','تجهیزات',equipment_options)}</div>
        <div class='card'><h3>مدیریت ساختمان‌ها و معادن</h3>{adjustment_form('building','ساختمان',building_options)}</div>
        <div class='card'><h3>منابع و دو نوع سکه</h3><div class='table-wrap'><table><tr><th>منبع</th><th>اهمیت</th><th>موجودی</th><th>واحد</th></tr>{''.join(f"<tr><td>{html.escape(resource_label(x['key']))}</td><td><span class='badge'>{resource_importance(x['key'])}٪</span></td><td><b>{x['amount']:,}</b></td><td>{html.escape(resource_unit(x['key']))}</td></tr>" for x in resources)}</table></div></div>
        <div class='card'><h3>نیروهای نظامی</h3><div class='table-wrap'><table><tr><th>نوع نیرو</th><th>تعداد</th><th>واحد شمارش</th></tr>{''.join(f"<tr><td>{html.escape(unit_label(x['key']))}</td><td><b>{x['amount']:,}</b></td><td>{html.escape(unit_count_unit(x['key']))}</td></tr>" for x in units)}</table></div></div>
        <div class='card'><h3>تجهیزات سپاه</h3><div class='table-wrap'><table><tr><th>تجهیز</th><th>موجودی</th><th>واحد</th></tr>{''.join(f"<tr><td>{EQUIPMENT_EMOJI.get(x['key'],'📦')} {html.escape(EQUIPMENT_LABELS.get(x['key'],x['key']))}</td><td><b>{x['amount']:,}</b></td><td>{html.escape(EQUIPMENT_UNITS.get(x['key'],'عدد'))}</td></tr>" for x in equipment)}</table></div></div>
        <div class='card'><h3>ساختمان‌ها و معادن</h3><div class='table-wrap'><table><tr><th>ساختمان</th><th>سطح</th></tr>{''.join(f"<tr><td>{html.escape(building_label(x['key']))}</td><td><b>{x['level']}</b></td></tr>" for x in buildings)}</table></div></div>
        <p><a href='/?tab=players'>بازگشت به فهرست بازیکنان</a></p>"""
        return render_template_string(SHELL, title="پرونده کامل بازیکن", body=body, notice=request.args.get("notice", ""))

    @app.post("/player/<int:player_id>/profile")
    @owner
    def update_player_profile(player_id):
        verify_csrf()
        display_name = request.form.get("display_name", "").strip()[:80]
        realm = request.form.get("realm", "").strip()[:100]
        try:
            population = int(request.form.get("population", "0"))
            morale = int(request.form.get("public_morale", "75"))
        except ValueError:
            abort(400)
        if not display_name or not realm or population < 0 or population > 100_000_000_000 or not 0 <= morale <= 100:
            abort(400)
        with connect() as c:
            row = c.execute("UPDATE kok_players SET display_name=%s,realm=%s,population=%s,public_morale=%s WHERE id=%s RETURNING id",
                            (display_name, realm, population, morale, player_id)).fetchone()
            if not row:
                abort(404)
            audit(c, "player.profile.update", {"player_id": player_id, "realm": realm, "population": population, "public_morale": morale})
        return redirect(url_for("player_detail", player_id=player_id, notice="مشخصات و وضعیت مردم ذخیره شد."))

    @app.post("/player/<int:player_id>/adjust")
    @owner
    def adjust_player_asset(player_id):
        verify_csrf()
        kind = request.form.get("kind", "")
        key = request.form.get("key", "")
        mode = request.form.get("mode", "add")
        try:
            amount = int(request.form.get("amount", "-1"))
        except ValueError:
            abort(400)
        spec = {
            "resource": ("kok_resources", "amount", set(RESOURCES)),
            "unit": ("kok_units", "amount", set(UNITS)),
            "equipment": ("kok_equipment", "amount", set(EQUIPMENT_RECIPES)),
            "building": ("kok_buildings", "level", set(BUILDINGS)),
        }
        if kind not in spec or key not in spec[kind][2] or mode not in {"add","set","subtract"} or not 0 <= amount <= 1_000_000_000:
            abort(400)
        table, column, _ = spec[kind]
        with connect() as c:
            if not c.execute("SELECT id FROM kok_players WHERE id=%s", (player_id,)).fetchone():
                abort(404)
            current = c.execute(f"SELECT {column} AS value FROM {table} WHERE player_id=%s AND key=%s FOR UPDATE", (player_id,key)).fetchone()
            old = int(current["value"]) if current else 0
            new = amount if mode=="set" else old+amount if mode=="add" else old-amount
            if new < 0:
                return redirect(url_for("player_detail", player_id=player_id, notice="موجودی برای کاهش این مقدار کافی نیست."))
            c.execute(f"INSERT INTO {table}(player_id,key,{column}) VALUES(%s,%s,%s) ON CONFLICT(player_id,key) DO UPDATE SET {column}=EXCLUDED.{column}",
                      (player_id,key,new))
            audit(c, "player.asset.adjust", {"player_id":player_id,"kind":kind,"key":key,"old":old,"new":new})
        return redirect(url_for("player_detail", player_id=player_id, notice="دارایی بازیکن به‌روزرسانی شد."))

    @app.get("/backup/download/<path:filename>")
    @owner
    def backup_download(filename):
        if filename != Path(filename).name or not filename.startswith("shah-backup-"):
            abort(404)
        target = backup_directory() / filename
        if not target.is_file():
            abort(404)
        return send_file(target, as_attachment=True, download_name=filename, max_age=0)

    @app.post("/backup/create")
    @owner
    def backup_create():
        verify_csrf()
        selected = request.form.get("format", "json.gz")
        if selected not in {"json", "json.gz", "sql", "sql.gz"}:
            abort(400, "قالب بکاپ نامعتبر است.")
        fmt = "sql" if selected.startswith("sql") else "json"
        compressed = selected.endswith(".gz")
        passphrase = os.getenv("BACKUP_PASSPHRASE") or None
        with connect() as c:
            payload, meta = create_backup(c, passphrase=passphrase, compress=compressed, format=fmt)
        local_saved = False
        try:
            keep = max(1, int(os.getenv("BACKUP_KEEP", "8") or 8))
            save_backup(backup_directory(), meta["filename"], payload, keep)
            local_saved = True
        except OSError:
            app.logger.exception("Could not save local backup copy")
        response = send_file(
            __import__("io").BytesIO(payload),
            mimetype="application/octet-stream",
            as_attachment=True,
            download_name=meta["filename"],
            max_age=0,
        )
        response.headers["X-Backup-Local-Saved"] = "true" if local_saved else "false"
        return response

    @app.post("/backup/restore")
    @owner
    def backup_restore():
        verify_csrf()
        if request.form.get("confirm_restore") != "on":
            abort(400, "تأیید بازیابی الزامی است.")
        upload = request.files.get("backup_file")
        if not upload or not upload.filename or len(upload.filename) > 180:
            abort(400, "فایل بکاپ انتخاب نشده است.")
        payload = upload.read(50 * 1024 * 1024 + 1)
        if not payload or len(payload) > 50 * 1024 * 1024:
            abort(413, "حجم فایل بکاپ نامعتبر یا بیش از ۵۰ مگابایت است.")
        passphrase = os.getenv("BACKUP_PASSPHRASE") or None
        try:
            envelope = decode_backup(payload, passphrase=passphrase)
        except BackupError as exc:
            abort(400, str(exc))
        # A persistent safety copy is mandatory before replacing live data.
        with connect() as c:
            safety_payload, safety_meta = create_backup(c, passphrase=passphrase, compress=True)
        try:
            keep = max(1, int(os.getenv("BACKUP_KEEP", "8") or 8))
            safety_path = save_backup(backup_directory(), safety_meta["filename"], safety_payload, keep)
        except OSError as exc:
            abort(503, "نسخه ایمنی در فضای ذخیره‌سازی ثبت نشد؛ بازیابی برای حفاظت از داده‌ها متوقف شد.")
        try:
            with connect() as c:
                result = restore_backup(c, envelope)
                audit(c, "backup.restore", {"tables": result["tables"], "rows": result["rows"], "safety_file": safety_path.name})
        except BackupError as exc:
            abort(400, str(exc))
        return redirect("/?tab=backup&notice=" + __import__("urllib.parse", fromlist=["quote"]).quote(
            f"بازیابی موفق بود؛ جدول‌ها: {result['tables']}، ردیف‌ها: {result['rows']}، بازیکنان: {result['players']}."
        ))

    @app.post("/application/<int:application_id>/decision")
    @owner
    def application_decision(application_id):
        verify_csrf()
        decision = request.form.get("decision", "")
        if decision not in {"approved","rejected"}:
            abort(400)
        with connect() as c:
            app_row = c.execute("SELECT * FROM kok_applications WHERE id=%s AND status='pending' FOR UPDATE", (application_id,)).fetchone()
            if not app_row:
                abort(404)
            if decision == "approved":
                player = c.execute("""INSERT INTO kok_players(telegram_id,username,display_name,realm)
                    VALUES(%s,%s,%s,%s) ON CONFLICT(telegram_id) DO NOTHING RETURNING id""",
                    (app_row["telegram_id"],app_row["username"],app_row["display_name"],app_row["realm_name"])).fetchone()
                if player:
                    seed_player(c, player["id"], app_row["realm_id"])
            c.execute("UPDATE kok_applications SET status=%s,reviewed_at=now() WHERE id=%s", (decision,application_id))
            audit(c, "application."+decision, {"application_id":application_id,"telegram_id":app_row["telegram_id"]})
        if bot is not None:
            try:
                msg = "✅ درخواست فرمانروایی شما تأیید شد. اکنون می‌توانید وارد بازی شوید." if decision=="approved" else "❌ درخواست فرمانروایی شما رد شد."
                bot.send_message(int(app_row["telegram_id"]), msg)
            except Exception:
                pass
        return redirect("/?tab=applications&notice=" + ("درخواست تأیید شد." if decision=="approved" else "درخواست رد شد."))

    @app.post("/player/<int:player_id>/grant")
    @owner
    def grant_resource(player_id):
        verify_csrf()
        resource = request.form.get("resource", "")
        try:
            amount = int(request.form.get("amount", "0"))
        except ValueError:
            abort(400)
        if resource not in RESOURCES or amount < 1 or amount > 1_000_000_000:
            abort(400)
        with connect() as c:
            exists = c.execute("SELECT id FROM kok_players WHERE id=%s", (player_id,)).fetchone()
            if not exists:
                abort(404)
            c.execute("INSERT INTO kok_resources(player_id,key,amount) VALUES(%s,%s,%s) ON CONFLICT(player_id,key) DO UPDATE SET amount=kok_resources.amount+EXCLUDED.amount",
                      (player_id, resource, amount))
            audit(c, "player.resource.grant", {"player_id": player_id, "resource": resource, "amount": amount})
        return redirect(url_for("player_detail", player_id=player_id, notice="منبع با موفقیت به بازیکن اعطا شد."))

    @app.post("/broadcast")
    @owner
    def broadcast():
        verify_csrf()
        message = request.form.get("message", "").strip()
        if not message or len(message) > 3900:
            abort(400)
        sent, failed = send_to_players(html.escape(message))
        with connect() as c:
            audit(c, "broadcast.players", {"sent":sent,"failed":failed,"length":len(message)})
        return redirect("/?tab=broadcast&notice=" + __import__("urllib.parse",fromlist=["quote"]).quote(f"ارسال تمام شد؛ موفق: {sent}، ناموفق: {failed}."))

    @app.post("/release")
    @owner
    def release():
        verify_csrf()
        message = request.form.get("message", "").strip()
        if not message or len(message) > 3900:
            abort(400)
        with connect() as c:
            c.execute("INSERT INTO kok_settings(key,value) VALUES('update_announcement',%s) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value", (message,))
            audit(c, "release.announcement.save", {"length":len(message),"published":False})
        return redirect("/?tab=updates&notice=" + __import__("urllib.parse",fromlist=["quote"]).quote("متن اطلاعیه ذخیره شد؛ هنوز برای بازیکنان یا کانال منتشر نشده است."))

    @app.post("/release/publish")
    @owner
    def release_publish():
        verify_csrf()
        if bot is None:
            abort(503, "ارسال پیام در دسترس نیست.")
        with connect() as c:
            configured = c.execute("SELECT value FROM kok_settings WHERE key='update_announcement'").fetchone()
            channel = c.execute("SELECT value FROM kok_settings WHERE key='international_channel_id'").fetchone()
            message = str(configured["value"] or "").strip() if configured else ""
            channel_id = str(channel["value"] or "").strip() if channel else ""
        if not message:
            abort(400, "ابتدا متن اطلاعیه را ذخیره کنید.")
        if not channel_id:
            abort(400, "کانال عمومی بازی در تنظیمات ثبت نشده است.")
        if not channel_id.lstrip("-").isdigit():
            channel_id = "@" + channel_id.strip().lstrip("@")
        public_message = "📢 <b>اطلاعیه شاه شاهان</b>\n\n" + html.escape(message)
        bot.send_message(channel_id, public_message, parse_mode="HTML", disable_web_page_preview=True)
        with connect() as c:
            audit(c, "release.announcement.publish_channel", {"channel_id":channel_id,"length":len(message)})
        return redirect("/?tab=updates&notice=" + __import__("urllib.parse",fromlist=["quote"]).quote("اطلاعیه با موفقیت در کانال عمومی بازی منتشر شد؛ برای بازیکنان پیام خصوصی ارسال نشد."))

    @app.post("/channel/add")
    @owner
    def channel_add():
        verify_csrf()
        channel_id = request.form.get("channel_id", "").strip()
        if channel_id and not channel_id.lstrip("-").isdigit():
            channel_id = "@" + channel_id.strip().strip("@").strip()
        title = request.form.get("title", "").strip()[:100]
        invite_url = request.form.get("invite_url", "").strip()[:300]
        if not channel_id or not title or (invite_url and not invite_url.startswith("https://t.me/")):
            abort(400)
        enabled = request.form.get("enabled") == "on"
        force_join = request.form.get("force_join") == "on"
        if force_join and not invite_url and not channel_id.startswith("@"):
            abort(400, "برای کانال خصوصیِ عضویت اجباری باید لینک دعوت ثبت شود.")
        auto_publish = request.form.get("auto_publish") == "on"
        with connect() as c:
            c.execute("""INSERT INTO kok_channels(channel_id,title,invite_url,enabled,force_join,auto_publish)
                VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT(channel_id) DO UPDATE SET title=EXCLUDED.title,invite_url=EXCLUDED.invite_url,enabled=EXCLUDED.enabled,force_join=EXCLUDED.force_join,auto_publish=EXCLUDED.auto_publish""",
                (channel_id,title,invite_url,enabled,force_join,auto_publish))
            audit(c, "channel.upsert", {"channel_id":channel_id,"title":title,"force_join":force_join,"auto_publish":auto_publish})
        return redirect("/?tab=channels&notice=کانال ذخیره شد.")

    @app.post("/channel/<int:channel_id>/delete")
    @owner
    def channel_delete(channel_id):
        verify_csrf()
        with connect() as c:
            c.execute("DELETE FROM kok_channels WHERE id=%s", (channel_id,))
            audit(c, "channel.delete", {"channel_id":channel_id})
        return redirect("/?tab=channels&notice=کانال حذف شد.")

    @app.post("/offer/<int:offer_id>/close")
    @owner
    def offer_close(offer_id):
        verify_csrf()
        with connect() as c:
            row = c.execute("UPDATE kok_offers SET status='cancelled' WHERE id=%s AND status='open' RETURNING id", (offer_id,)).fetchone()
            if not row:
                abort(404)
            audit(c, "market.offer.close", {"offer_id":offer_id})
        return redirect("/?tab=market&notice=پیشنهاد بازار بسته شد.")

    @app.post("/relation/create")
    @owner
    def relation_create():
        verify_csrf()
        try:
            source = int(request.form.get("from_player", "0"))
            target = int(request.form.get("to_player", "0"))
        except ValueError:
            abort(400)
        kind = request.form.get("kind", "")
        if source == target or kind not in {"war","alliance"}:
            abort(400)
        with connect() as c:
            found = c.execute("SELECT id,telegram_id,realm FROM kok_players WHERE id=ANY(%s)", ([source,target],)).fetchall()
            if len(found) != 2:
                abort(404)
            c.execute("""INSERT INTO kok_relations(from_player,to_player,kind,status)
                VALUES(%s,%s,%s,'active') ON CONFLICT(from_player,to_player,kind)
                DO UPDATE SET status='active'""", (source,target,kind))
            audit(c, "relation.create", {"from_player":source,"to_player":target,"kind":kind})
        by_id = {int(x["id"]): x for x in found}
        source_realm = html.escape(str(by_id[source]["realm"]))
        target_realm = html.escape(str(by_id[target]["realm"]))
        if kind == "war":
            send_to_international_channel(f"⚔️ <b>خبر فوری جنگ</b>\n🏰 {source_realm} علیه {target_realm} اعلام جنگ کرد.")
            if bot is not None:
                try:
                    bot.send_message(int(by_id[target]["telegram_id"]), f"⚔️ <b>اعلام جنگ</b>\nقلمرو <b>{source_realm}</b> علیه قلمرو شما اعلام جنگ کرد.", parse_mode="HTML")
                except Exception:
                    app.logger.info("Could not privately notify defender about admin-declared war")
        else:
            send_to_international_channel(f"🤝 <b>خبر دیپلماتیک</b>\nپیمان میان {source_realm} و {target_realm} ثبت شد.")
            if bot is not None:
                try:
                    bot.send_message(int(by_id[target]["telegram_id"]), f"🤝 <b>درخواست پیمان</b>\nاز سوی قلمرو <b>{source_realm}</b> برای شما ثبت شد.", parse_mode="HTML")
                except Exception:
                    app.logger.info("Could not privately notify ruler about admin alliance")
        return redirect("/?tab=diplomacy&notice=رابطه دیپلماتیک ثبت شد.")

    @app.post("/relation/<int:relation_id>/end")
    @owner
    def relation_end(relation_id):
        verify_csrf()
        with connect() as c:
            row = c.execute("""SELECT r.id,r.kind,a.realm from_realm,b.realm to_realm
                FROM kok_relations r JOIN kok_players a ON a.id=r.from_player JOIN kok_players b ON b.id=r.to_player
                WHERE r.id=%s AND r.status='active' FOR UPDATE OF r""", (relation_id,)).fetchone()
            if not row:
                abort(404)
            c.execute("UPDATE kok_relations SET status='ended' WHERE id=%s", (relation_id,))
            audit(c, "relation.end", {"relation_id":relation_id,"kind":row["kind"]})
        label = "جنگ" if row["kind"] == "war" else "رابطه دیپلماتیک"
        send_to_international_channel(f"🕊️ <b>پایان {label}</b>\nرابطه میان {html.escape(str(row['from_realm']))} و {html.escape(str(row['to_realm']))} پایان یافت.")
        return redirect("/?tab=diplomacy&notice=رابطه پایان یافت.")

    @app.post("/setting")
    @owner
    def setting():
        verify_csrf()
        key = request.form.get("key", "").strip()[:80]
        value = request.form.get("value", "").strip()[:500]
        if not key:
            abort(400)
        with connect() as c:
            c.execute("INSERT INTO kok_settings(key,value) VALUES(%s,%s) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value", (key, value))
            audit(c, "setting.update", {"key": key})
        return redirect("/?tab=settings&notice=" + __import__("urllib.parse", fromlist=["quote"]).quote("تنظیم ذخیره شد."))

    @app.post("/international-channel")
    @owner
    def international_channel_update():
        verify_csrf()
        channel_id = request.form.get("channel_id", "").strip()
        if channel_id and not channel_id.lstrip("-").isdigit():
            channel_id = "@" + channel_id.strip().strip("@")
        if not channel_id or len(channel_id) > 120 or (not channel_id.startswith("@") and not channel_id.lstrip("-").isdigit()):
            abort(400, "شناسه کانال معتبر نیست.")
        with connect() as c:
            c.execute("INSERT INTO kok_settings(key,value) VALUES('international_channel_id',%s) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value", (channel_id,))
            audit(c, "international_channel.update", {"channel_id": channel_id})
        return redirect("/?tab=settings&notice=" + __import__("urllib.parse", fromlist=["quote"]).quote("کانال بین‌المللی ذخیره شد."))
    return app
