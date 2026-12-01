# Git 同步、冲突与历史恢复

[简体中文 README](../README.zh-CN.md) · [English README](../README.md)

## 绑定仓库

1. 安装 Git for Windows 2.38 或更新版本。准备一个 GitHub 私有仓库，并把用于同步的 SSH 公钥添加到有仓库访问权限的账户。
2. 在 NoteOne 选择「保存 → 远程保存」，输入 GitHub SSH 仓库地址。选择 SSH 私钥文件，也可使用已配置的 SSH agent。加密私钥可在面板中输入密码解锁。
3. 选择端口 22，或在使用 GitHub 的备用 SSH 端点时选 443。保存绑定后可测试连接。默认分支为 `main`，开发者设置可修改分支。
4. 选「仅拉取」将远端改动合入本机。选「合并并推送」将合并后的日记写入本机，再上传。若首次绑定已有日记的仓库，两边历史独立时会先展示同步范围。

## 处理冲突

智能同步会自动处理互不重叠的改动。手动确认模式会先列出两端新增、修改和删除的日记。开发者模式还会显示分支、提交 ID 和本次请求的 Git 命令结果。

发生冲突时，从列表中选择待处理的日记。左侧是本地版本，右侧是远程版本，中间可以编辑结果。展开「查看共同祖先」可查看两端修改前的版本。

- 选择完整的一侧，或将两侧完整日记保留为两篇。保留两篇时，副本获得独立 ID 并保留图片和元数据。
- 对支持逐块处理的正文，可选择本地文字、远程文字或双方片段，再保存编辑结果。
- 所有冲突处理后才可以完成合并。「取消合并」保留同步前的日记与本地 Git 检查点。「稍后处理」可暂时关闭对话框。重新打开并启动同步即可回到待处理步骤。
- 推送失败时仍可查看本机内容。重试会重新检查远端分支，有新改动时重新规划合并。

## 恢复内容

- 从日记工具栏打开「历史版本」，比较当前正文与历史版本，复制正文、恢复旧版本或另存新日记。历史图片随当时的日记记录读取。
- 从 Git 面板打开「同步记录与恢复」，查看受影响的日记并预览撤销。可以恢复全部受影响日记，也可以只选部分。已发生后续修改的日记会保留，需单独核对。
- 恢复先生成独立的本机检查点，再保存当前日记的恢复结果。恢复后的改动会在下一次同步时作为新提交写入 Git。

### English quick reference

Open **Save → Remote save**, enter a private GitHub SSH repository and choose port 22 or 443. **Pull only** merges into the local journal. **Merge and push** waits for local storage before publishing. Use the merge editor to compare both versions and their common ancestor, keep one or both complete entries, or edit the result. **Version history** opens earlier versions of one entry. **Sync activity and recovery** previews individual changes from completed syncs before restoring them.
