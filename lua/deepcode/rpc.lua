local M = {}

local job_id = nil
local server_path = nil
local pending_callbacks = {}
local partial_line = ""

-- derive plugin root from module path (e.g. .../deepcode.nvim/lua/deepcode/rpc.lua → .../deepcode.nvim)
local module_path = package.searchpath("deepcode.rpc", package.path)
local plugin_dir = module_path and vim.fn.fnamemodify(module_path, ":h:h:h") or vim.fn.stdpath("data") .. "/lazy/deepcode.nvim"

function M.setup(config)
  server_path = plugin_dir .. "/node/dist/server.js"
end

function M.ensure_started()
  if job_id and vim.fn.jobwait({ job_id }, 0)[1] == -1 then
    return
  end
  M.start()
end

function M.start()
  job_id = vim.fn.jobstart({ "node", server_path }, {
    on_stdout = function(_, data)
      if not data then
        return
      end
      for _, line in ipairs(data) do
        local complete_line = partial_line .. (line or "")
        partial_line = ""
        local ok, msg = pcall(vim.json.decode, complete_line)
        if ok and type(msg) == "table" then
          M._handle_message(msg)
        else
          partial_line = complete_line
        end
      end
    end,
    on_stderr = function(_, data)
      if data then
        for _, line in ipairs(data) do
          if line and line ~= "" then
            vim.schedule(function()
              vim.notify("[deepcode] " .. line, vim.log.levels.WARN)
            end)
          end
        end
      end
    end,
    on_exit = function()
      job_id = nil
    end,
  })

  if job_id == 0 or job_id == -1 then
    vim.notify("[deepcode] Failed to start Node.js server", vim.log.levels.ERROR)
    job_id = nil
  end
end

function M._handle_message(msg)
  if msg.type == "content_delta" then
    require("deepcode.ui").append_content(msg.content or "")
  elseif msg.type == "content_done" then
    require("deepcode.ui").on_content_done()
  elseif msg.type == "confirm_mutation" then
    require("deepcode.ui").show_diff_dialog(msg.file_path, msg.diff_preview)
  elseif msg.type == "error" then
    vim.schedule(function()
      vim.notify("[deepcode] " .. (msg.message or "Unknown error"), vim.log.levels.ERROR)
    end)
  end
end

function M.send_prompt(text)
  if not job_id then
    vim.notify("[deepcode] Server not started", vim.log.levels.ERROR)
    return
  end
  local msg = vim.json.encode({ type = "prompt", text = text })
  vim.fn.chansend(job_id, msg .. "\n")
end

function M.confirm_mutation(file_path, accepted)
  if not job_id then
    return
  end
  local msg = vim.json.encode({ type = "mutation_response", file_path = file_path, accepted = accepted })
  vim.fn.chansend(job_id, msg .. "\n")
end

function M.interrupt()
  if not job_id then
    return
  end
  local msg = vim.json.encode({ type = "interrupt" })
  vim.fn.chansend(job_id, msg .. "\n")
end

function M.stop()
  if job_id then
    vim.fn.jobstop(job_id)
    job_id = nil
  end
end

return M
